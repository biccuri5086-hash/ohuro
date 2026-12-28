import { GACHA_PETS, STARTER_PET } from "./pets";

// ゆのすけを先頭に置き、残りは仮の★が少ない順に並べる。
export const catalog = [
  { ...STARTER_PET, stars: null },
  ...[...GACHA_PETS].sort((a, b) => a.stars - b.stars),
];

export type CatalogEntry = (typeof catalog)[number];
export type CatalogData = { ownedIds: readonly string[] };

export function ownershipOf(entry: CatalogEntry, data: CatalogData) {
  return data.ownedIds.includes(entry.id) ? "owned" : "unowned";
}
