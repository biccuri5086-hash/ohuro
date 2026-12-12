import "server-only";

// アプリ本体のログイン（Supabase Auth）の設定（Issue #118）。
//  - 使うのは公開してよい URL と anon（publishable）キーだけ。service_role キーはここでは使わない
//  - ログインのリンクの戻り先は APP_BASE_URL から作る（リクエストの Host ヘッダーは信用しない）
export type AuthEnv = {
  supabaseUrl: string;
  supabaseAnonKey: string;
  baseUrl: string;
};

/** 設定がそろっていなければ null（ログインを使えない状態。画面では「準備中」と出す） */
export function readAuthEnv(env: Readonly<Record<string, string | undefined>> = process.env): AuthEnv | null {
  const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const baseUrl = env.APP_BASE_URL;
  if (!supabaseUrl || !supabaseAnonKey || !baseUrl) return null;
  try {
    const supa = new URL(supabaseUrl);
    const base = new URL(baseUrl);
    // 本番では https のみ。ローカル開発（localhost）だけ http を許す
    const local = (u: URL) => ["localhost", "127.0.0.1"].includes(u.hostname);
    if ((supa.protocol !== "https:" && !local(supa)) || (base.protocol !== "https:" && !local(base))) return null;
    return { supabaseUrl: supa.origin, supabaseAnonKey, baseUrl: base.origin };
  } catch {
    return null;
  }
}

/** ログインのリンクを開いたあとの戻り先（認証の受け口）。next は safeNextPath を通した値を渡す */
export function loginRedirectUrl(baseUrl: string, next: string): string {
  const url = new URL("/auth/callback", baseUrl);
  url.searchParams.set("next", next);
  return url.toString();
}
