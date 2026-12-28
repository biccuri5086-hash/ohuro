import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// アプリのログイン（Issue #137・D-038）の検査。
// ルートの Vitest からは mobile/ の TypeScript を読み込まず、ファイルの中身を文字列として確かめる（tests/mobile/shared.test.ts と同じ理由）。

const mobileDir = fileURLToPath(new URL("../../mobile/", import.meta.url));
const read = (rel: string) => readFileSync(join(mobileDir, rel), "utf8");

function listSources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name.startsWith(".")) return [];
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return listSources(p);
    return /\.(ts|tsx|js|json)$/.test(name) && name !== "package-lock.json" ? [p] : [];
  });
}

describe("秘密の鍵をアプリに入れない", () => {
  it("mobile/ のどこにも service_role・secret キー・DB の接続文字列を書いていない", () => {
    for (const file of listSources(mobileDir)) {
      const src = readFileSync(file, "utf8");
      expect(src, file).not.toMatch(/service_role|SERVICE_ROLE|sb_secret_|SUPABASE_SECRET|DATABASE_URL|postgres(ql)?:\/\//);
    }
  });

  it("アプリが読む設定は公開してよい EXPO_PUBLIC_SUPABASE_URL・ANON_KEY だけで、秘密の鍵らしい値は使わない", () => {
    const client = read("src/auth/client.ts");
    const envNames = [...client.matchAll(/process\.env\.([A-Z0-9_]+)/g)].map((m) => m[1]);
    expect(new Set(envNames)).toEqual(new Set(["EXPO_PUBLIC_SUPABASE_URL", "EXPO_PUBLIC_SUPABASE_ANON_KEY"]));
    expect(client).toContain("readAppAuthEnv(");
  });
});

describe("ログインの方法（メールに届く 6 桁のコード）", () => {
  const login = read("src/screens/LoginScreen.tsx");

  it("コードを送り、コードで確かめる（リンクやパスワードは使わない）", () => {
    expect(login).toContain("signInWithOtp(");
    expect(login).toMatch(/verifyOtp\(\{[^}]*type: "email"/);
    expect(login).not.toMatch(/emailRedirectTo|signInWithPassword|password:/);
  });

  it("入力は共有の検証を通し、エラーの中身は画面に出さない", () => {
    expect(login).toContain("normalizeEmail(");
    expect(login).toContain("normalizeOtpCode(");
    expect(login).toContain("loginErrorMessage(");
    expect(login).not.toMatch(/error\.message/);
  });
});

describe("ログイン状態の保存", () => {
  const client = read("src/auth/client.ts");
  const storage = read("src/auth/storage.ts");

  it("端末の安全な保存場所（SecureStore）に置き、この端末だけで読める設定にする", () => {
    expect(client).toContain("storage: secureSessionStorage");
    expect(client).toContain("detectSessionInUrl: false");
    expect(storage).toContain('from "expo-secure-store"');
    expect(storage).toContain("WHEN_UNLOCKED_THIS_DEVICE_ONLY");
    expect(storage).not.toMatch(/AsyncStorage/);
  });

  it("ログアウトはこの端末のログイン状態を消す", () => {
    expect(read("src/screens/ProfileScreen.tsx")).toContain('signOut({ scope: "local" })');
  });
});

describe("ログインしていないとゲームの画面に入れない", () => {
  it("App はセッションがなければログインの画面だけを出す", () => {
    const app = read("App.tsx");
    expect(app).toMatch(/!session\)\s*\{\s*body = <LoginScreen/);
    expect(app).toMatch(/!session\)\s*\{\s*body = <LoginScreen[^>]+\/>;\s*\} else \{\s*body = <SignedInScreens[^>]+\/>;/);
  });
});

describe("プロフィールの更新は表示名だけ", () => {
  it("update には display_name だけを渡す（DB の権限も display_name だけ）", () => {
    const profile = read("src/screens/ProfileScreen.tsx");
    const updates = [...profile.matchAll(/\.update\(\{([^}]*)\}\)/g)].map((m) => m[1]!.trim());
    expect(updates).toEqual(["display_name: normalized"]);
  });
});

describe("プロフィールの初期読み込み（Codex の指摘 #142）", () => {
  it("読み込みが終わるまで入力と保存を止め、遅い応答が入力中の表示名を上書きしない", () => {
    const profile = read("src/screens/ProfileScreen.tsx");
    expect(profile).toMatch(/useState\(false\)/);
    expect(profile).toMatch(/setLoaded\(true\)/);
    expect(profile).toMatch(/editable=\{loaded && !busy\}/);
    expect(profile).toMatch(/label="保存する"[^>]*disabled=\{!loaded \|\| busy\}/);
    expect(profile).toMatch(/async function save\(\) \{\s*if \(!loaded\) return;/);
  });
});

describe("Supabase のメールの設定手順（Codex の指摘 #142）", () => {
  it("SECURITY.md に Magic Link と Confirm sign up の両方のテンプレートを変えると書いてある", () => {
    const security = readFileSync(fileURLToPath(new URL("../../SECURITY.md", import.meta.url)), "utf8");
    expect(security).toContain("Magic Link と Confirm sign up の両方のテンプレート");
    expect(security).toContain("{{ .Token }}");
  });
});

describe("通しの確認で見つけた不具合（#285）", () => {
  const app = read("App.tsx");
  const profile = read("src/screens/ProfileScreen.tsx");
  it("ログアウトしたら「ホーム」に戻す（次のログインでも入浴の画面を最初に出す）", () => {
    expect(app).toContain("<SignedInScreens key={session.user.id}");
    expect(app).toMatch(/useState<Tab>\("ホーム"\)/);
  });
  it("Android では、時計の表示の分だけ上を空ける（SafeAreaView は iPhone だけで効く）", () => {
    expect(app).toMatch(/paddingTop: Platform\.OS === "android" \? \(NativeStatusBar\.currentHeight/);
  });
  it("プロフィールの読み込みに失敗したら、編集・保存を止めたまま「再読み込み」を出す", () => {
    expect(profile).toMatch(/setLoadFailed\(true\);\s*return;/);
    expect(profile).toMatch(/\{loadFailed && <Button label="再読み込み" onPress=\{reload\}/);
  });
  it("ビルドの種類ごとに、EAS の環境（公開してよい設定値の置き場所）を選ぶ", () => {
    const eas = JSON.parse(read("eas.json")) as { build: Record<string, { environment?: string }> };
    expect(Object.fromEntries(Object.entries(eas.build).map(([k, v]) => [k, v.environment]))).toEqual({
      development: "development",
      preview: "preview",
      production: "production",
    });
  });
});
