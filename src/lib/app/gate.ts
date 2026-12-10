// アプリ本体（ゲーム）の画面の出し分け（Issue #118・D-034）。
//  - 開発中のため、本番（Vercel の production）では明示的に開けるまで 404 にする（試作の /lab と同じ考え方）
//  - ゲームの画面（/app 以下）はログインしている人だけ。していなければログイン画面へ案内する
//  - 判定に必要な情報が足りないとき（Supabase の設定がない等）は、通さない側に倒す
type Env = Readonly<Record<string, string | undefined>>;

/** アプリ本体（ログイン・ゲームの画面）を開いてよい環境か */
export function isAppEnabled(env: Env = process.env): boolean {
  if (env.VERCEL_ENV === "production") return env.OHURO_APP_ENABLED === "1";
  if (env.VERCEL_ENV) return env.VERCEL_ENV === "preview" || env.VERCEL_ENV === "development";
  return env.NODE_ENV === "development" || env.NODE_ENV === "test" || env.OHURO_APP_ENABLED === "1";
}

/** アプリ本体に属するパスか（ログイン画面・認証の戻り先・ゲームの画面） */
export function isAppPath(pathname: string): boolean {
  return ["/app", "/login", "/auth"].some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** ログインが必要なパスか（ゲームの画面） */
export function requiresLogin(pathname: string): boolean {
  return pathname === "/app" || pathname.startsWith("/app/");
}

export type GateDecision = { kind: "not_found" } | { kind: "login"; next: string } | { kind: "pass" };

/** パス・環境・ログイン状態から、通す／ログインへ案内する／404 を決める */
export function decideAppGate(input: { pathname: string; search?: string; enabled: boolean; hasUser: boolean }): GateDecision {
  if (!isAppPath(input.pathname)) return { kind: "pass" };
  if (!input.enabled) return { kind: "not_found" };
  if (requiresLogin(input.pathname) && !input.hasUser) {
    return { kind: "login", next: `${input.pathname}${input.search ?? ""}` };
  }
  return { kind: "pass" };
}

/**
 * ログインの後に戻す先を、同じサイトの中のパスに限る（外部のサイトへ飛ばされないように）。
 * 許すのは "/app" か "/app/..." だけ。それ以外・おかしな値は "/app" にする。
 */
export function safeNextPath(raw: unknown): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 512) return "/app";
  // 制御文字・バックスラッシュ・スキームや "//" で始まる値（別のサイト）を拒否
  if (/[\u0000-\u001f\u007f\\]/.test(raw)) return "/app";
  if (!raw.startsWith("/") || raw.startsWith("//")) return "/app";
  let url: URL;
  try {
    url = new URL(raw, "https://app.invalid");
  } catch {
    return "/app";
  }
  if (url.origin !== "https://app.invalid") return "/app";
  if (!requiresLogin(url.pathname)) return "/app";
  return `${url.pathname}${url.search}`;
}
