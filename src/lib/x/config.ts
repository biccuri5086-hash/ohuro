// X（旧 Twitter）公式アカウントの URL の設定（Issue #278・第 1 段階）。クライアント・サーバー共通。
// URL そのものは公開情報だが、値は所有者が用意する。コードに URL を直書きしない。
//
// - 公開してよい環境変数 NEXT_PUBLIC_X_PROFILE_URL（ビルド時にブラウザ用のコードへ埋め込まれる）
//   未設定（または許可されない形式）のときは、X のリンクも注記も出さず、プライバシーポリシーの X の記載も出さない（今の表示と同じ）
// - 設定の手順は docs/x/X_PROFILE_SETUP.md

/** X のアカウント URL として許可するホスト（https のみ）。環境変数の誤入力で別サイトへ送らないための検査 */
export const X_URL_ALLOWED_HOSTS: readonly string[] = ["x.com", "twitter.com"];

/** ブラウザ用のコードに埋め込むため、process.env.NEXT_PUBLIC_… の形のまま書く（動的な参照にしない） */
const RAW_X_PROFILE_URL: string | undefined = process.env.NEXT_PUBLIC_X_PROFILE_URL;

/**
 * x.com / twitter.com の https URL（アカウントのページ）だけを返す。
 * それ以外（未設定・空・空白だけ・http・ほかのホスト・www などの別のホスト・認証情報つき・ポート指定・
 * アカウントのパスがないもの・スキームの偽装）は null
 */
export function normalizeXProfileUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (value === "" || value.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "" || url.port !== "") return null;
  if (!X_URL_ALLOWED_HOSTS.includes(url.hostname)) return null;
  // https://x.com/ だけ（アカウントを指さないもの）は出さない
  if (url.pathname === "" || url.pathname === "/") return null;
  return url.toString();
}

/** 実際の設定値（環境変数）。有効な形式でなければ null */
export const X_PROFILE_URL: string | null = normalizeXProfileUrl(RAW_X_PROFILE_URL);

/** X のフォローを出す設定になっているか（URL が有効な形式で設定されている） */
export function isXProfileEnabled(url: string | null = X_PROFILE_URL): boolean {
  return normalizeXProfileUrl(url) !== null;
}
