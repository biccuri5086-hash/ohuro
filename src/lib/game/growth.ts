// お湯わらしの強化の設定値と計算（Issue #288・#309。画面・環境に依存しない。Web とアプリで共有する）。
// 数値はすべて【仮】（DECISIONS.md D-286-1・D-286-3）。経験値・レベル・凸・費用を決めるのは DB の関数で、
// ここは表示用の写し（DB の public.pet_growth_settings・pet_level_for・pet_milestones・pet_milestone_materials と同じ）。
// 一致は tests/db/pet-growth.test.ts・tests/db/pet-milestones.test.ts で確かめる
import type { MaterialId } from "./materials";

/** 始めた人全員に渡すお湯わらし（public.items の id）。★の表示は未定なので、マスタの rarity_tier を表示に使わない */
export const STARTER_PET_ID = "pet_yunosuke";

/** 入浴 1 回（1 日 1 回まで）で、編成の子それぞれに付く経験値【仮】。入浴の長さ・遅延時間では変わらない */
export const PET_BATH_EXP = 100;
/** 1 レベル上げるのに要る経験値【仮】（Lv1〜10 から上げるとき） */
export const PET_EXP_PER_LEVEL = 50;
/** 要る経験値が増える区切り【仮】（10 レベルごと）と、増える量【仮】 */
export const PET_EXP_BAND_LEVELS = 10;
export const PET_EXP_BAND_STEP = 30;
/** 節目の間隔【仮】。5 の倍数のレベルで止まり、コインと素材で超える */
export const PET_MILESTONE_STEP = 5;
/** 最高のレベル【仮】 */
export const PET_LEVEL_CAP = 100;
/** 編成の最大の数【仮】 */
export const PET_PARTY_SIZE = 3;
/** ゆのすけの凸が 1 つ進む、累計の入浴の日数【仮】 */
export const YUNOSUKE_AWAKENING_BATHS = [10, 30, 60, 100] as const;

export type PetMilestone = { level: number; coins: number; materials: Partial<Record<MaterialId, number>> };

/** 節目を超えるコインと素材【仮】（D-286-3 の表）。要らない素材は書かない */
export const PET_MILESTONES: readonly PetMilestone[] = [
  { level: 5, coins: 500, materials: {} },
  { level: 10, coins: 1000, materials: { yunohana: 5 } },
  { level: 15, coins: 1500, materials: { yunohana: 5 } },
  { level: 20, coins: 2000, materials: { yunohana: 10 } },
  { level: 25, coins: 2500, materials: { yunohana: 10 } },
  { level: 30, coins: 3000, materials: { yunohana: 15 } },
  { level: 35, coins: 3500, materials: { yunohana: 15 } },
  { level: 40, coins: 4000, materials: { yunohana: 75, yudama: 10 } },
  { level: 45, coins: 4500, materials: { yunohana: 75, yudama: 10 } },
  { level: 50, coins: 5000, materials: { yunohana: 125, yudama: 13 } },
  { level: 55, coins: 5500, materials: { yunohana: 125, yudama: 12 } },
  { level: 60, coins: 6000, materials: { yunohana: 175, yudama: 15 } },
  { level: 65, coins: 6500, materials: { yunohana: 175, yudama: 15 } },
  { level: 70, coins: 7000, materials: { yunohana: 250, yudama: 75, yunokessho: 18 } },
  { level: 75, coins: 7500, materials: { yunohana: 250, yudama: 75, yunokessho: 17 } },
  { level: 80, coins: 8000, materials: { yunohana: 300, yudama: 100, yunokessho: 20 } },
  { level: 85, coins: 8500, materials: { yunohana: 300, yudama: 100, yunokessho: 20 } },
  { level: 90, coins: 9000, materials: { yunohana: 350, yudama: 125, yunokessho: 23 } },
  { level: 95, coins: 9500, materials: { yunohana: 350, yudama: 125, yunokessho: 22 } },
];

/** そのレベルから 1 つ上げるのに要る経験値 */
export function petExpToNext(level: number): number {
  return PET_EXP_PER_LEVEL + PET_EXP_BAND_STEP * Math.floor((level - 1) / PET_EXP_BAND_LEVELS);
}

/** そのレベルになるのに要る、累計の経験値（Lv1 は 0） */
export function petTotalExpFor(level: number): number {
  let total = 0;
  for (let l = 1; l < level; l++) total += petExpToNext(l);
  return total;
}

/** 累計の経験値と、超えた節目（まだなら 0）から決まるレベル */
export function petLevelFor(exp: number, milestoneCleared: number): number {
  const max = Math.min(milestoneCleared + PET_MILESTONE_STEP, PET_LEVEL_CAP);
  let level = 1;
  while (level < max && petTotalExpFor(level + 1) <= exp) level++;
  return level;
}

/** 節目を超えるコインと素材。節目ではないレベル・最高のレベルでは null */
export function petMilestoneCost(milestone: number): PetMilestone | null {
  return PET_MILESTONES.find((m) => m.level === milestone) ?? null;
}

/**
 * 節目の状態。growing: まだ節目に届いていない／ready: コインと素材で超えられる（持っている数は見ない）／
 * max: 最高のレベル（この先の節目は無い）
 */
export function petMilestoneState(level: number, milestoneCleared: number): "growing" | "ready" | "max" {
  if (level >= PET_LEVEL_CAP) return "max";
  return level < milestoneCleared + PET_MILESTONE_STEP ? "growing" : "ready";
}

/** 累計の入浴の日数から決まる、ゆのすけの凸（0〜4） */
export function yunosukeAwakening(bathDays: number): number {
  return YUNOSUKE_AWAKENING_BATHS.filter((n) => n <= bathDays).length;
}
