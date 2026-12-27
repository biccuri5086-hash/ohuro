import { STARTER_PET_ID } from "./growth";

// Issue #299 の登録予定 ID と D-286-1 の★【仮】。ゆのすけの★は未定。
export const catalog = [
  { id: "yunosuke", name: "ゆのすけ", itemId: STARTER_PET_ID, tier: null },
  { id: "rakkoru", name: "らっこる", itemId: "pet_rakkoru", tier: 1 },
  { id: "mizuhane", name: "みずはね", itemId: "pet_mizuhane", tier: 1 },
  { id: "yuzukapi", name: "ゆずかぴ", itemId: "pet_yuzukapi", tier: 1 },
  { id: "ishikorori", name: "いしころり", itemId: "pet_ishikorori", tier: 1 },
  { id: "awamoko", name: "あわもこ", itemId: "pet_awamoko", tier: 2 },
  { id: "hotarubi", name: "ほたるび", itemId: "pet_hotarubi", tier: 2 },
  { id: "kuragera", name: "くらげら", itemId: "pet_kuragera", tier: 2 },
  { id: "hinomaru", name: "ひのまる", itemId: "pet_hinomaru", tier: 2 },
  { id: "yuzunyan", name: "ゆずにゃん", itemId: "pet_yuzunyan", tier: 2 },
  { id: "ryuusei", name: "りゅうせい", itemId: "pet_ryuusei", tier: 3 },
  { id: "furopen", name: "ふろペン", itemId: "pet_furopen", tier: 3 },
  { id: "yugekitsune", name: "ゆげきつね", itemId: "pet_yugekitsune", tier: 3 },
] as const;

export type CatalogEntry = (typeof catalog)[number];
export type CatalogData = { ownedIds: readonly string[] };

export function ownershipOf(entry: CatalogEntry, data: CatalogData) {
  return data.ownedIds.includes(entry.itemId) ? "owned" : "unowned";
}
