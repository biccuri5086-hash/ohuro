// 広告流入元（UTM）の取得（ブラウザ専用）。
// 最初に LP を開いたときの UTM をタブ単位（sessionStorage）で保持し、登録時に送る。
import { type LpId, sanitizeUtm, type Utm, UTM_KEYS } from "./validation";

const STORAGE_KEY = "ohuro_utm";

export function readUtmFromSearch(search: string): Utm {
  const params = new URLSearchParams(search);
  const raw: Record<string, string> = {};
  for (const key of UTM_KEYS) {
    const v = params.get(key);
    if (v) raw[key] = v;
  }
  return sanitizeUtm(raw);
}

/** URL に UTM があればそれを保存して返す。なければ保存済みの値を返す */
export function captureUtm(search: string, storage: Pick<Storage, "getItem" | "setItem"> | undefined): Utm {
  const fromUrl = readUtmFromSearch(search);
  try {
    if (Object.keys(fromUrl).length > 0) {
      storage?.setItem(STORAGE_KEY, JSON.stringify(fromUrl));
      return fromUrl;
    }
    const saved = storage?.getItem(STORAGE_KEY);
    return saved ? sanitizeUtm(JSON.parse(saved)) : {};
  } catch {
    // ストレージが使えない環境（プライベートモード等）では URL の値だけ使う
    return fromUrl;
  }
}

/**
 * /yado と混ぜずに集計する LP（D-233-1）。パス → utm_content の末尾に付ける目印。
 * 目印は、訪問などのイベントと登録の両方に付ける。集計ビューは utm_content ごとなので、行が自然に分かれる
 */
const LP_TAGS: Readonly<Record<string, string>> = { "/yado2": "yado2" };
const UTM_MAX = 100;

export function lpTagFor(pathname: string): string | null {
  const path = pathname.replace(/\/+$/, "");
  return Object.hasOwn(LP_TAGS, path) ? LP_TAGS[path]! : null;
}

/** 目印のある LP なら utm_content を「元の値.目印」（UTM なしなら「目印」）にする。ほかの LP では何も変えない */
export function withLpTag(utm: Utm, pathname: string): Utm {
  const tag = lpTagFor(pathname);
  if (!tag) return utm;
  const content = utm.utm_content;
  return { ...utm, utm_content: content ? `${content.slice(0, UTM_MAX - tag.length - 1)}.${tag}` : tag };
}

/** パス → 記録する LP の種類（Issue #282）。utm_content の目印とは別の列に保存する */
const LP_BY_PATH: Readonly<Record<string, LpId>> = { "": "home", "/yado": "yado", "/yado2": "yado2" };

/** 開いている LP の種類。一覧にないページは null（パスそのものは送らない） */
export function lpIdFor(pathname: string): LpId | null {
  const path = pathname.replace(/\/+$/, "");
  return Object.hasOwn(LP_BY_PATH, path) ? LP_BY_PATH[path]! : null;
}
