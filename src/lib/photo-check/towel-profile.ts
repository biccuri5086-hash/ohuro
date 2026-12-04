// 自分のタオルの登録（Issue #86・D-026）。試作 /lab/photo-check だけで使う。
// - 端末のブラウザ（localStorage）に残すのは、画像から作った「特徴の数値」だけ。画像・縮小画像・Base64 は残さない
// - 端末の外には送らない
// - 結果はチェックの手助けで、入浴の証明ではない（PHOTO-8）

/** localStorage のキー（DATA_HANDLING.md 2 章の表と一致させる） */
export const PROFILE_STORAGE_KEY = "ohuro_lab_towel_profile";
/** 登録できる回数の上限【仮】（D-026） */
export const PROFILE_MAX_ITEMS = 3;
/** 1 回の登録で残す数値の個数の上限【仮】（D-026） */
export const PROFILE_MAX_DIM = 1280;
/** 「登録したタオルに近い」とする類似度（コサイン類似度。-1〜1）の下限【仮】。#86 の測定で見直す */
export const PROFILE_MIN_SIMILARITY = 0.6;
/** 保存の前に丸める小数の桁数（数値を必要以上に細かく残さない） */
const DIGITS = 4;

export type TowelProfile = {
  v: 1;
  /** 特徴を出したモデル（別のモデルの特徴とは比べない） */
  model: string;
  items: number[][];
};

/** 必要なところだけ持つ保存場所（テストでは差し替える） */
export type ProfileStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function round(x: number): number {
  const p = 10 ** DIGITS;
  return Math.round(x * p) / p;
}

function isVector(x: unknown): x is number[] {
  return Array.isArray(x) && x.length > 0 && x.length <= PROFILE_MAX_DIM && x.every((n) => typeof n === "number" && Number.isFinite(n));
}

/** 保存された文字列を読み、形が正しいときだけ返す（壊れていれば null） */
export function parseProfile(raw: string | null): TowelProfile | null {
  if (!raw) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const d = data as Record<string, unknown>;
  const keys = Object.keys(d).sort().join(",");
  if (keys !== "items,model,v" || d.v !== 1 || typeof d.model !== "string" || !Array.isArray(d.items)) return null;
  if (d.items.length > PROFILE_MAX_ITEMS || !d.items.every(isVector)) return null;
  const dim = (d.items[0] as number[] | undefined)?.length;
  if (!d.items.every((it) => (it as number[]).length === dim)) return null;
  return { v: 1, model: d.model, items: d.items as number[][] };
}

export function loadProfile(storage: ProfileStorage, model: string): TowelProfile | null {
  const p = parseProfile(storage.getItem(PROFILE_STORAGE_KEY));
  return p && p.model === model ? p : null;
}

/**
 * 特徴を 1 つ登録して保存し、新しい登録を返す。上限を超えたら古いものから消す。
 * 保存するのは数値の並びだけ（丸めてから保存する）。
 */
export function addToProfile(storage: ProfileStorage, model: string, embedding: ArrayLike<number>): TowelProfile {
  const vec = Array.from(embedding, round);
  if (!isVector(vec)) throw new Error("特徴の形が正しくありません");
  const current = loadProfile(storage, model);
  const items = current && current.items[0]?.length === vec.length ? current.items : [];
  const next: TowelProfile = { v: 1, model, items: [...items, vec].slice(-PROFILE_MAX_ITEMS) };
  storage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(next));
  return next;
}

/**
 * 登録を残す場所（端末のブラウザの localStorage）。使えないとき（設定で止めている等）は null。
 * 画面のコードは localStorage を直接触らず、ここと上の関数だけを通す（DATA_HANDLING.md 3 章の例外を 1 か所に閉じる）
 */
export function browserProfileStorage(): ProfileStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** 登録を消す */
export function clearProfile(storage: ProfileStorage): void {
  storage.removeItem(PROFILE_STORAGE_KEY);
}

export function cosineSimilarity(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}

export type ProfileMatch = { similarity: number; matched: boolean };

/** 登録した特徴のうち、いちばん近いものとの類似度で「登録したタオルに近いか」を決める */
export function matchProfile(profile: TowelProfile, embedding: ArrayLike<number>, minSimilarity = PROFILE_MIN_SIMILARITY): ProfileMatch {
  const similarity = profile.items.reduce((best, it) => Math.max(best, cosineSimilarity(it, embedding)), -1);
  return { similarity, matched: similarity >= minSimilarity };
}
