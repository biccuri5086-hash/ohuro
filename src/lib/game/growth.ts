// お湯わらしの強化の設定値と計算（Issue #288。画面・環境に依存しない。Web とアプリで共有する）。
// 数値はすべて【仮】（DECISIONS.md D-286-1・D-286-3）。経験値・レベル・凸・費用を決めるのは DB の関数で、
// ここは表示用の写し（DB の public.pet_growth_settings・pet_level_for と同じ）。一致は tests/db/pet-growth.test.ts で確かめる

/** 始めた人全員に渡すお湯わらし（public.items の id）。★の表示は未定なので、マスタの rarity_tier を表示に使わない */
export const STARTER_PET_ID = "pet_yunosuke";

/** 入浴 1 回（1 日 1 回まで）で、編成の子それぞれに付く経験値【仮】。入浴の長さ・遅延時間では変わらない */
export const PET_BATH_EXP = 100;
/** 1 レベル上げるのに要る経験値【仮】（Lv1〜10 から上げるとき） */
export const PET_EXP_PER_LEVEL = 50;
/** 節目の間隔【仮】。5 の倍数のレベルで止まり、コインで超える */
export const PET_MILESTONE_STEP = 5;
/** 節目のコインの上がり幅【仮】（Lv5 で 500） */
export const PET_MILESTONE_COIN_STEP = 500;
/** いま作ってある最高のレベル。ここから先は素材のショップができてから（2 回目の Issue） */
export const PET_LEVEL_CAP = 10;
/** 編成の最大の数【仮】 */
export const PET_PARTY_SIZE = 3;
/** ゆのすけの凸が 1 つ進む、累計の入浴の日数【仮】 */
export const YUNOSUKE_AWAKENING_BATHS = [10, 30, 60, 100] as const;

/** 累計の経験値と、超えた節目（まだなら 0）から決まるレベル */
export function petLevelFor(exp: number, milestoneCleared: number): number {
  return Math.min(1 + Math.floor(exp / PET_EXP_PER_LEVEL), milestoneCleared + PET_MILESTONE_STEP, PET_LEVEL_CAP);
}

/** 節目を超えるコイン */
export function petMilestoneCost(milestone: number): number {
  return PET_MILESTONE_COIN_STEP * (milestone / PET_MILESTONE_STEP);
}

/**
 * 節目の状態。growing: まだ節目に届いていない／ready: コインで超えられる（残高は見ない）／
 * unavailable: この先は準備中（素材のショップができてから）
 */
export function petMilestoneState(level: number, milestoneCleared: number): "growing" | "ready" | "unavailable" {
  const milestone = milestoneCleared + PET_MILESTONE_STEP;
  if (level < milestone) return "growing";
  return milestone >= PET_LEVEL_CAP ? "unavailable" : "ready";
}

/** 累計の入浴の日数から決まる、ゆのすけの凸（0〜4） */
export function yunosukeAwakening(bathDays: number): number {
  return YUNOSUKE_AWAKENING_BATHS.filter((n) => n <= bathDays).length;
}
