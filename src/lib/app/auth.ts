// アプリのログイン（メールに届く 6 桁のコード。Issue #137・D-038）で使う、画面・環境に依存しない処理。
// Web とアプリ（mobile/）で共有する。秘密の鍵（service_role）は扱わない。

type Env = Readonly<Record<string, string | undefined>>;

export type AppAuthEnv = { supabaseUrl: string; supabaseAnonKey: string };

/**
 * アプリに埋め込む Supabase の設定（公開してよい URL と anon キーだけ）を読む。
 * そろっていない・おかしいときは null（ログインを使えない状態。画面で「準備中」と出す）。
 * 本番は https のみ。ローカルの開発（localhost・127.0.0.1・Android のエミュレーターの 10.0.2.2）だけ http を許す。
 */
export function readAppAuthEnv(env: Env): AppAuthEnv | null {
  const url = env.EXPO_PUBLIC_SUPABASE_URL;
  const key = env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  if (looksLikeServiceRoleKey(key)) return null;
  try {
    const u = new URL(url);
    const local = ["localhost", "127.0.0.1", "10.0.2.2"].includes(u.hostname);
    if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return null;
    return { supabaseUrl: u.origin, supabaseAnonKey: key };
  } catch {
    return null;
  }
}

/** 秘密の鍵（service_role・secret キー）らしい値か。アプリに入れてはいけないため、見つけたら使わない */
export function looksLikeServiceRoleKey(key: string): boolean {
  if (key.startsWith("sb_secret_")) return true;
  const parts = key.split(".");
  if (parts.length !== 3) return false;
  try {
    const payload = JSON.parse(base64UrlDecode(parts[1]!)) as { role?: unknown };
    return payload.role === "service_role";
  } catch {
    return false;
  }
}

function base64UrlDecode(s: string): string {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=");
  // JWT の中身の JSON のうち、見たいのは英数字の role だけなので、文字コードの変換はしない
  // （React Native の Hermes では TextDecoder が使えない場合があるため）
  return atob(b64);
}

/** メールアドレスを整える（前後の空白を除き、小文字にする）。形がおかしいもの・長すぎるものは null */
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const email = raw.trim().toLowerCase();
  if (email.length < 3 || email.length > 254) return null;
  if (/[\s\u0000-\u001f\u007f]/.test(email)) return null;
  if (!/^[^@]+@[^@]+\.[^@]+$/.test(email)) return null;
  return email;
}

/** 入力された確認コードを整える（全角数字・空白・ハイフンを許して、半角 6 桁にする）。6 桁にならなければ null */
export function normalizeOtpCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const half = raw.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[\s\-ー－]/g, "");
  return /^\d{6}$/.test(half) ? half : null;
}

/**
 * ログインの画面に出す文言を、Supabase のエラーから決める。
 * 「そのメールアドレスにアカウントがあるか」が分かる文言は出さない。エラーの中身（メールアドレスを含みうる）は出さない。
 */
export function loginErrorMessage(step: "send" | "verify", error: { status?: number; code?: string } | null): string | null {
  if (!error) return null;
  if (error.status === 429 || error.code === "over_email_send_rate_limit" || error.code === "over_request_rate_limit") {
    return "時間をおいて、もう一度お試しください。";
  }
  if (step === "verify") return "コードが違うか、期限が切れています。もう一度コードを送ってください。";
  return "コードを送れませんでした。メールアドレスを確かめて、もう一度お試しください。";
}

/**
 * ログイン状態を端末の安全な保存場所（Keychain・Keystore）に置くための分割。
 * 1 つの値に入る大きさに上限があるため、決まった長さに切って保存し、読むときにつなぐ。
 */
export const SECURE_CHUNK_SIZE = 1800;

export function splitForSecureStore(value: string, size = SECURE_CHUNK_SIZE): string[] {
  if (size <= 0) throw new Error("size は 1 以上");
  if (value.length === 0) return [""];
  const chunks: string[] = [];
  for (let i = 0; i < value.length; i += size) chunks.push(value.slice(i, i + size));
  return chunks;
}

/** 保存用のキー（Keychain・Keystore のキーに使える文字だけにする） */
export function secureStoreKey(key: string, index: number | "count"): string {
  return `${key.replace(/[^A-Za-z0-9._-]/g, "_")}.${index}`;
}
