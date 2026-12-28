// アイテム・ペットの共通育成レベルの設定値（Issue #163。画面・環境に依存しない。Web とアプリで共有する）
// 数値はすべて【仮】で、確定扱いしない（GAME_DESIGN.md 2・3 章、OPEN-3・OPEN-4）。実体は DB のマスタ（public.items）

/** アイテムの種別（GAME-1〜3・5）。DB の items.kind の check と同じ */
export const ITEM_KINDS = ["pet", "costume", "furniture"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

/** 仮の初期アイテムの数【仮】（Issue #163 のマイグレーションの件数。後から足した「ゆのすけ」（Issue #288）と、お湯わらし 12 体（Issue #299。pets.ts）・家具 12 品目（Issue #300。furniture.ts）は含まない） */
export const INITIAL_ITEM_COUNT = 12;

/** ペットの共通育成レベル（pet_levels）の初期値【仮】と下限。今後使わない: レベルはお湯わらしごと（growth.ts。Issue #288） */
export const PET_LEVEL_INITIAL = 1;
export const PET_LEVEL_MIN = 1;

/** レア度の枠【仮】。段階の数・名前は未確定（OPEN-3） */
export const RARITY_TIER_MIN = 1;
export const RARITY_TIER_MAX = 5;

export function isItemKind(raw: unknown): raw is ItemKind {
  return typeof raw === "string" && (ITEM_KINDS as readonly string[]).includes(raw);
}
