// LINE 公式アカウントの「友だち追加」URL の設定と、広告（utm_content）ごとの切り替え（Issue #273・第 1 段階）。
// クライアント・サーバー共通。URL そのものは公開情報だが、値は所有者が用意する。コードに実在しない URL や仮の URL を確定値として書かない。
//
// - 共通 URL: 公開してよい環境変数 NEXT_PUBLIC_LINE_ADD_FRIEND_URL（ビルド時にブラウザ用のコードへ埋め込まれる）
//   未設定（または許可されない形式）のときは、LINE のボタンも注記も出さず、プライバシーポリシーの LINE の記載も出さない
// - 広告ごとの対応表: LINE_ADD_FRIEND_URL_BY_CONTENT（utm_content → 友だち追加 URL）。中身は空。書き方は docs/line/ADD_FRIEND_SETUP.md
//   該当がなければ共通 URL を使う。共通 URL がないときは、対応表があっても何も出さない（機能ごとオフ）

/** 友だち追加 URL として許可するホスト（https のみ）。環境変数・対応表の誤入力で別サイトへ送らないための検査 */
export const LINE_URL_ALLOWED_HOSTS: readonly string[] = ["lin.ee", "line.me", "page.line.me"];

/**
 * 広告（utm_content）ごとの友だち追加 URL。キーは URL に付ける utm_content の値そのもの（例: ad_a_v1。/yado2 の目印「.yado2」は付けない）。
 * 中身は所有者が用意する（友だち追加の経路を広告ごとに作り、その URL を #273 に書く）。いまは空
 * 例（この形で追記する。値は例であり、実在する URL ではない）:
 *   ad_a_v1: "https://lin.ee/（所有者が用意した経路ごとの ID）",
 */
export const LINE_ADD_FRIEND_URL_BY_CONTENT: Readonly<Record<string, string>> = {};

/** ブラウザ用のコードに埋め込むため、process.env.NEXT_PUBLIC_… の形のまま書く（動的な参照にしない） */
const RAW_COMMON_URL: string | undefined = process.env.NEXT_PUBLIC_LINE_ADD_FRIEND_URL;

/** 許可されたホストの https URL だけを返す。それ以外（未設定・空・http・ほかのホスト・認証情報つき）は null */
export function normalizeLineUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (value === "" || value.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "") return null;
  if (!LINE_URL_ALLOWED_HOSTS.includes(url.hostname)) return null;
  return url.toString();
}

export type LineAddFriendConfig = {
  /** 共通 URL（環境変数の値）。未設定なら機能ごとオフ */
  commonUrl: string | undefined;
  /** utm_content → URL の対応表 */
  byContent: Readonly<Record<string, string>>;
};

/** この訪問者に出す友だち追加 URL。機能がオフ（共通 URL なし）のときは null */
export function resolveLineAddFriendUrl(utmContent: string | undefined, config: LineAddFriendConfig): string | null {
  const common = normalizeLineUrl(config.commonUrl);
  if (!common) return null;
  if (utmContent && Object.hasOwn(config.byContent, utmContent)) {
    const perAd = normalizeLineUrl(config.byContent[utmContent]);
    if (perAd) return perAd;
  }
  return common;
}

/** 実際の設定（環境変数＋対応表） */
export const LINE_ADD_FRIEND_CONFIG: LineAddFriendConfig = {
  commonUrl: RAW_COMMON_URL,
  byContent: LINE_ADD_FRIEND_URL_BY_CONTENT,
};

/** LINE の友だち追加を出す設定になっているか（共通 URL が有効な形式で設定されている） */
export function isLineAddFriendEnabled(config: LineAddFriendConfig = LINE_ADD_FRIEND_CONFIG): boolean {
  return normalizeLineUrl(config.commonUrl) !== null;
}
