// お湯わらしの好感度（なかよし度）の設定値と段階の計算（Issue #334。画面・環境に依存しない。Web とアプリで共有する）。
// 数値はすべて【仮】（DECISIONS.md D-329-1。毎日その子と入浴し、その子をなでるを上限まで行うと 30 日で最大の段階）。
// 好感度を付けて確定するのは DB の関数で、ここは表示用の写し（DB の public.pet_affection_settings・pet_affection_stage と同じ）。
// 一致は tests/db/pet-affection.test.ts で確かめる。好感度はレベルの経験値（./growth）とは別のデータで、下がらない

/** 入浴の完了 1 回（1 日 1 回まで）で、いっしょにお風呂に入る子に付く好感度【仮】 */
export const AFFECTION_BATH_POINTS = 10;
/** なでる 1 回で付く好感度【仮】 */
export const AFFECTION_TOUCH_POINTS = 1;
/** 1 日になでて好感度が上がる回数の上限【仮】（お湯わらし 1 体ごと。相談役の指示 2026-12-29）。1 体の 1 日の合計（5）は入浴 1 回（10）より少ない */
export const AFFECTION_TOUCH_DAILY_LIMIT = 5;
/** 段階が始まる累計の値【仮】（はじめ・1 日目・4 日目・12 日目・30 日目＝最大） */
export const AFFECTION_STAGE_THRESHOLDS = [0, 15, 60, 180, 450] as const;
/** 累計の上限（最大の段階の値）。これより上には増やさない（D-329-1 の 6） */
export const AFFECTION_MAX_POINTS = AFFECTION_STAGE_THRESHOLDS[AFFECTION_STAGE_THRESHOLDS.length - 1]!;
/** 段階の数（最大の段階） */
export const AFFECTION_MAX_STAGE = AFFECTION_STAGE_THRESHOLDS.length;

/** 累計の値から決まる段階（1 から始まる。1 は「はじめ」）。最大の段階より先は増えない */
export function affectionStage(points: number): number {
  const value = Number.isFinite(points) ? Math.max(0, points) : 0;
  return AFFECTION_STAGE_THRESHOLDS.filter((threshold) => threshold <= value).length;
}

// なでるのコイン（Issue #347。DECISIONS.md D-337-3）。数値はすべて【仮】。
// 付けて確定するのは DB の touch_pet（public.pet_touch_coin_settings）で、ここは表示用の写し。一致は tests/db/touch-coins.test.ts で確かめる。
// 好感度の量・回数（上の値）は変えない。コインは、なでるが受け付けられたとき（好感度が上がったとき）だけ付く

/** なでる 1 回で付くコイン【仮】 */
export const TOUCH_COIN_REWARD = 10;
/** 1 日にコインが付くなでるの回数の上限【仮】（全部のお湯わらしの合計）。4 回目からは好感度だけ上がる */
export const TOUCH_COIN_DAILY_LIMIT = 3;
/** 1 日のなでるのコインの最大（入浴のコイン 1,000 よりずっと少なくする。D-337-3 の 3） */
export const TOUCH_COIN_DAILY_MAX = TOUCH_COIN_REWARD * TOUCH_COIN_DAILY_LIMIT;
