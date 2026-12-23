// 素材一覧は art/characters.json。既存 DB の仮 ID と絵の対応も試作用。
export const catalog = [
  { id: "asahigitsune", name: "あさひぎつね", itemId: "pet_01", tier: 1 },
  { id: "furopen", name: "ふろペン", itemId: "pet_02", tier: 2 },
  { id: "kuragera", name: "くらげら", itemId: "pet_03", tier: 3 },
  { id: "mizuhane", name: "みずはね", itemId: "pet_04", tier: 4 },
  { id: "rakkoru", name: "らっこる", itemId: null, tier: null },
  { id: "ryuusei", name: "りゅうせい", itemId: null, tier: null },
  { id: "yugekitsune", name: "ゆげきつね", itemId: null, tier: null },
  { id: "yuzukapi", name: "ゆずかぴ", itemId: null, tier: null },
  { id: "yuzunyan", name: "ゆずにゃん", itemId: null, tier: null },
] as const;

export type CatalogEntry = (typeof catalog)[number];
export type Ownership = "owned" | "unowned" | "unknown";
export type CatalogData = { ownedIds: readonly string[]; source: "server" | "preview" };

export const previewCatalogData: CatalogData = { ownedIds: ["pet_01"], source: "preview" };

export function ownershipOf(entry: CatalogEntry, data: CatalogData): Ownership {
  if (!entry.itemId) return "unknown";
  return data.ownedIds.includes(entry.itemId) ? "owned" : "unowned";
}
