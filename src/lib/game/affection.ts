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
// 好感度の量・回数（上の値）は変えない。コインは、なでるが受け付けられたとき（好感度が上がったとき）と、好感度が最大の子をなでたとき（D-347-1）に付く

/** なでる 1 回で付くコイン【仮】 */
export const TOUCH_COIN_REWARD = 10;
/** 1 日にコインが付くなでるの回数の上限【仮】（全部のお湯わらしの合計）。4 回目からは好感度だけ上がる */
export const TOUCH_COIN_DAILY_LIMIT = 3;
/** 1 日のなでるのコインの最大（入浴のコイン 1,000 よりずっと少なくする。D-337-3 の 3） */
export const TOUCH_COIN_DAILY_MAX = TOUCH_COIN_REWARD * TOUCH_COIN_DAILY_LIMIT;

// ── 段階ごとのごほうびとレベル上限（Issue #346。DECISIONS.md D-339-1。GAME_DESIGN.md 3.6）。数値はすべて【仮】 ──
// DB の public.pet_affection_reward_settings の写し。開放を判定して確定するのは DB で、ここは表示用。
// 一致は tests/db/affection-rewards.test.ts で確かめる

/** 段階ごとの、そのお湯わらしのレベル上限【仮】（段階 1 から順） */
export const AFFECTION_LEVEL_CAPS = [10, 20, 30, 40, 50] as const;
/** 名前で呼んでくれるセリフ（文字）が開く段階【仮】 */
export const AFFECTION_CALL_NAME_STAGE = 2;
/** ボイス 1・2 が開く段階【仮】（中身の音声は別の Issue） */
export const AFFECTION_VOICE_STAGES = [3, 4] as const;
/** 専用エモート 1・2 が開く段階【仮】（中身の絵は別の Issue） */
export const AFFECTION_EMOTE_STAGES = [3, 5] as const;
/** 称号の ID と、開く段階【仮】（高い段階の称号が優先） */
export const AFFECTION_TITLES = [
  { stage: 4, id: "nakayoshi" },
  { stage: 5, id: "ichiban_nakayoshi" },
] as const;
export type AffectionTitleId = (typeof AFFECTION_TITLES)[number]["id"];
/** 呼び名の最大の文字数【仮】 */
export const CALL_NAME_MAX_LENGTH = 12;

function clampStage(stage: number): number {
  return Number.isInteger(stage) ? Math.min(Math.max(stage, 1), AFFECTION_LEVEL_CAPS.length) : 1;
}

/** 段階から決まるレベル上限（DB の pet_level_cap_for_stage と同じ） */
export function affectionLevelCap(stage: number): number {
  return AFFECTION_LEVEL_CAPS[clampStage(stage) - 1]!;
}

/** 段階から決まる称号の ID（まだ無ければ null。DB の pet_affection_title と同じ） */
export function affectionTitle(stage: number): AffectionTitleId | null {
  const value = Number.isInteger(stage) ? stage : 1;
  return [...AFFECTION_TITLES].reverse().find((t) => t.stage <= value)?.id ?? null;
}

/** 段階で開いたボイス・専用エモートの数 */
export function affectionUnlocks(stage: number): { voices: number; emotes: number; callNameLine: boolean } {
  return {
    voices: AFFECTION_VOICE_STAGES.filter((s) => s <= stage).length,
    emotes: AFFECTION_EMOTE_STAGES.filter((s) => s <= stage).length,
    callNameLine: stage >= AFFECTION_CALL_NAME_STAGE,
  };
}
