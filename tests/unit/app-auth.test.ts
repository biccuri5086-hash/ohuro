// アプリ本体のログインの土台（Issue #118）の単体テスト
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { proxy } from "@/proxy";
import { decideAppGate, isAppEnabled, isAppPath, requiresLogin, safeNextPath } from "@/lib/app/gate";
import { DISPLAY_NAME_INPUT_MAX_UNITS, DISPLAY_NAME_MAX, displayNameLength, normalizeDisplayName } from "@/lib/app/profile";
import { loginRedirectUrl, readAuthEnv } from "@/server/auth/config";

describe("アプリ本体を開いてよい環境（isAppEnabled）", () => {
  it("本番（Vercel production）は、明示的に開けるまで閉じる", () => {
    expect(isAppEnabled({ VERCEL_ENV: "production" })).toBe(false);
    expect(isAppEnabled({ VERCEL_ENV: "production", OHURO_APP_ENABLED: "0" })).toBe(false);
    expect(isAppEnabled({ VERCEL_ENV: "production", OHURO_APP_ENABLED: "1" })).toBe(true);
  });
  it("プレビュー・開発では開く", () => {
    expect(isAppEnabled({ VERCEL_ENV: "preview" })).toBe(true);
    expect(isAppEnabled({ VERCEL_ENV: "development" })).toBe(true);
  });
  it("Vercel 以外では、開発・テストか明示的な指定のときだけ開く", () => {
    expect(isAppEnabled({ NODE_ENV: "development" })).toBe(true);
    expect(isAppEnabled({ NODE_ENV: "production" })).toBe(false);
    expect(isAppEnabled({ NODE_ENV: "production", OHURO_APP_ENABLED: "1" })).toBe(true);
  });
});

describe("パスの判定", () => {
  it("アプリ本体のパス", () => {
    for (const p of ["/app", "/app/home", "/login", "/auth/callback", "/auth/logout"]) expect(isAppPath(p)).toBe(true);
    for (const p of ["/", "/privacy", "/apple", "/loginx", "/authx", "/lab"]) expect(isAppPath(p)).toBe(false);
  });
  it("ログインが必要なのはゲームの画面（/app 以下）だけ", () => {
    expect(requiresLogin("/app")).toBe(true);
    expect(requiresLogin("/app/room")).toBe(true);
    expect(requiresLogin("/login")).toBe(false);
    expect(requiresLogin("/auth/callback")).toBe(false);
    expect(requiresLogin("/apple")).toBe(false);
  });
});

describe("出し分け（decideAppGate）", () => {
  it("ログインしていない人はゲームの画面に入れず、ログイン画面へ案内される（戻り先を保つ）", () => {
    expect(decideAppGate({ pathname: "/app", enabled: true, hasUser: false })).toEqual({ kind: "login", next: "/app" });
    expect(decideAppGate({ pathname: "/app/room", search: "?a=1", enabled: true, hasUser: false })).toEqual({
      kind: "login",
      next: "/app/room?a=1",
    });
  });
  it("ログインしている人は通す", () => {
    expect(decideAppGate({ pathname: "/app", enabled: true, hasUser: true })).toEqual({ kind: "pass" });
  });
  it("ログイン画面と認証の受け口は、ログインしていなくても通す", () => {
    expect(decideAppGate({ pathname: "/login", enabled: true, hasUser: false })).toEqual({ kind: "pass" });
    expect(decideAppGate({ pathname: "/auth/callback", enabled: true, hasUser: false })).toEqual({ kind: "pass" });
  });
  it("開いてはいけない環境では、ログインしていても 404", () => {
    for (const pathname of ["/app", "/login", "/auth/callback"]) {
      expect(decideAppGate({ pathname, enabled: false, hasUser: true })).toEqual({ kind: "not_found" });
    }
  });
  it("アプリ本体以外のパスには関わらない", () => {
    expect(decideAppGate({ pathname: "/", enabled: false, hasUser: false })).toEqual({ kind: "pass" });
  });
});

describe("ログイン後の戻り先（safeNextPath）は同じサイトのゲームの画面だけ", () => {
  it("ゲームの画面のパスはそのまま（クエリも保つ）", () => {
    expect(safeNextPath("/app")).toBe("/app");
    expect(safeNextPath("/app/room?tab=1")).toBe("/app/room?tab=1");
  });
  it.each([
    ["外部のサイト", "https://evil.example/app"],
    ["スキーム省略の外部", "//evil.example/app"],
    ["バックスラッシュ", "/\\evil.example"],
    ["javascript:", "javascript:alert(1)"],
    ["相対パス", "app"],
    ["ゲーム以外のパス", "/login"],
    ["似た名前", "/apple"],
    ["パスの上り", "/app/../login"],
    ["改行", "/app\n/x"],
    ["空", ""],
    ["文字列以外", 123],
    ["長すぎる", `/app/${"a".repeat(600)}`],
  ])("%s は /app にする", (_label, raw) => {
    expect(safeNextPath(raw)).toBe("/app");
  });
});

describe("ログインの設定（readAuthEnv）", () => {
  const ok = { NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon", APP_BASE_URL: "https://ohuro-quest.com" };
  it("そろっていれば使える（末尾のパスは落とす）", () => {
    expect(readAuthEnv({ ...ok, APP_BASE_URL: "https://ohuro-quest.com/foo" })).toEqual({
      supabaseUrl: "https://x.supabase.co",
      supabaseAnonKey: "anon",
      baseUrl: "https://ohuro-quest.com",
    });
  });
  it("足りないときは使えない（null）", () => {
    for (const key of Object.keys(ok)) {
      expect(readAuthEnv({ ...ok, [key]: undefined })).toBeNull();
    }
  });
  it("http はローカルだけ許す", () => {
    expect(readAuthEnv({ ...ok, APP_BASE_URL: "http://ohuro-quest.com" })).toBeNull();
    expect(readAuthEnv({ ...ok, NEXT_PUBLIC_SUPABASE_URL: "http://x.supabase.co" })).toBeNull();
    expect(readAuthEnv({ ...ok, APP_BASE_URL: "http://localhost:3000" })?.baseUrl).toBe("http://localhost:3000");
  });
  it("おかしな URL は使えない", () => {
    expect(readAuthEnv({ ...ok, APP_BASE_URL: "not a url" })).toBeNull();
  });
  it("リンクの戻り先は決めたサイトの /auth/callback", () => {
    expect(loginRedirectUrl("https://ohuro-quest.com", "/app/room")).toBe("https://ohuro-quest.com/auth/callback?next=%2Fapp%2Froom");
  });
});

describe("表示名の文字数の数え方（入力欄とサーバーで同じ）", () => {
  it("絵文字（サロゲートペア）も 1 文字として数える", () => {
    expect(displayNameLength("\u{1F6C1}".repeat(20))).toBe(20);
    expect(normalizeDisplayName("\u{1F6C1}".repeat(20))).toBe("\u{1F6C1}".repeat(20));
    expect(normalizeDisplayName("\u{1F6C1}".repeat(21))).toBeNull();
  });
  it("入力欄の maxLength（UTF-16 単位）が、絵文字 20 文字を切り捨てない", () => {
    expect("\u{1F6C1}".repeat(DISPLAY_NAME_MAX).length).toBeLessThanOrEqual(DISPLAY_NAME_INPUT_MAX_UNITS);
  });
});

describe("表示名（normalizeDisplayName）", () => {
  it("前後の空白を除いて 1〜20 文字", () => {
    expect(normalizeDisplayName("  ありす ")).toBe("ありす");
    expect(normalizeDisplayName("あ".repeat(20))).toBe("あ".repeat(20));
    expect(normalizeDisplayName("あ".repeat(21))).toBeNull();
    expect(normalizeDisplayName("   ")).toBeNull();
  });
  it("制御文字・見えない文字・文字列以外は拒否", () => {
    expect(normalizeDisplayName("a\u0000b")).toBeNull();
    expect(normalizeDisplayName("a\u202eb")).toBeNull();
    expect(normalizeDisplayName("a\u200bb")).toBeNull();
    expect(normalizeDisplayName(null)).toBeNull();
  });
  it("絵文字は 1 文字として数える", () => {
    expect(normalizeDisplayName("🛁".repeat(20))).toBe("🛁".repeat(20));
  });
});

describe("proxy.ts でのアプリ本体の出し分け", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("本番（明示的に開けていない）では、ログイン画面もゲームの画面も 404", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    for (const path of ["/app", "/login", "/auth/callback?code=x"]) {
      const res = await proxy(new NextRequest(`https://ohuro-quest.com${path}`));
      expect(res.status, path).toBe(404);
    }
  });

  it("ログインの設定がないときは、ゲームの画面に入れずログイン画面へ案内する（通さない側に倒す）", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    const res = await proxy(new NextRequest("https://example.vercel.app/app/room?a=1"));
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get("location")!);
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("next")).toBe("/app/room?a=1");
  });

  it("ログイン画面は、ログインしていなくても開け、検索エンジンに載せない", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    const res = await proxy(new NextRequest("https://example.vercel.app/login"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("LP などアプリ本体以外のパスには関わらない", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    const res = await proxy(new NextRequest("https://ohuro-quest.com/"));
    expect(res.status).toBe(200);
  });
});
