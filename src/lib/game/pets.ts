// お湯わらしの一覧（Issue #299。画面・環境に依存しない。Web とアプリで共有する）。
// ★の割り振りは【仮】（DECISIONS.md D-380-1。ガチャの 12 体はすべて ★3）。実体は DB のマスタ（public.items）で、ここは表示用の写し。
// 一致は tests/db/pet-master.test.ts で確かめる。ガチャの率・抽選の対象はここでは決めない（DB の public.gacha_pool）
import { STARTER_PET_ID } from "./growth";

/** ★の数【仮】（1〜3） */
export type PetStars = 1 | 2 | 3;

/** ガチャに入れるお湯わらし 12 体【仮】（D-286-1・D-380-1） */
export const GACHA_PETS = [
  { id: "pet_ryuusei", name: "りゅうせい", stars: 3 },
  { id: "pet_furopen", name: "ふろペン", stars: 3 },
  { id: "pet_yugekitsune", name: "ゆげきつね", stars: 3 },
  { id: "pet_awamoko", name: "あわもこ", stars: 3 },
  { id: "pet_hotarubi", name: "ほたるび", stars: 3 },
  { id: "pet_kuragera", name: "くらげら", stars: 3 },
  { id: "pet_hinomaru", name: "ひのまる", stars: 3 },
  { id: "pet_yuzunyan", name: "ゆずにゃん", stars: 3 },
  { id: "pet_rakkoru", name: "らっこる", stars: 3 },
  { id: "pet_mizuhane", name: "みずはね", stars: 3 },
  { id: "pet_yuzukapi", name: "ゆずかぴ", stars: 3 },
  { id: "pet_ishikorori", name: "いしころり", stars: 3 },
] as const satisfies readonly { id: string; name: string; stars: PetStars }[];

/** 始めた人全員に渡すお湯わらし。★は未定（D-286-1 の保留）なので持たせない。DB の rarity_tier の 1 は仮の値 */
export const STARTER_PET = { id: STARTER_PET_ID, name: "ゆのすけ" } as const;

/** 開発用の仮のペット（Issue #163）。本物のお湯わらしではないので、図鑑などの一覧から除く。ガチャの入れ替えまで DB に残す */
export const PLACEHOLDER_PET_IDS = ["pet_01", "pet_02", "pet_03", "pet_04"] as const;
