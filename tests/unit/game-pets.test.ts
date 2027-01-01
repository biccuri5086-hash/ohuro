import { describe, expect, it } from "vitest";
import { GACHA_PETS, PLACEHOLDER_PET_IDS, STARTER_PET } from "@/lib/game/pets";

// DB のマスタとの一致は tests/db/pet-master.test.ts
describe("お湯わらしの一覧（Issue #299・D-286-1・D-380-1【仮】）", () => {
  it("★の割り振りは、12 体すべて ★3（D-380-1）", () => {
    const names = (stars: number) => GACHA_PETS.filter((p) => p.stars === stars).map((p) => p.name);
    expect(names(3)).toEqual([
      "りゅうせい", "ふろペン", "ゆげきつね", "あわもこ", "ほたるび", "くらげら",
      "ひのまる", "ゆずにゃん", "らっこる", "みずはね", "ゆずかぴ", "いしころり",
    ]);
    expect(names(2)).toEqual([]);
    expect(names(1)).toEqual([]);
  });

  it("ゆのすけは★を持たず、12 体・仮のペットとは別の一覧で、識別子は重ならない", () => {
    expect(STARTER_PET).toEqual({ id: "pet_yunosuke", name: "ゆのすけ" });
    const ids = [...GACHA_PETS.map((p) => p.id), STARTER_PET.id, ...PLACEHOLDER_PET_IDS];
    expect(ids).toHaveLength(17);
    expect(new Set(ids).size).toBe(17);
  });
});
