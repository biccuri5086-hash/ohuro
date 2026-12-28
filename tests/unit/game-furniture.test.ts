import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  FURNITURE_GRADES,
  FURNITURE_ITEMS,
  FURNITURE_KINDS,
  FURNITURE_SIZES,
  PLACEHOLDER_FURNITURE_IDS,
  isValidFurniturePurchaseKey,
} from "@/lib/game/furniture";
import { HOME_FURNITURE_MAX } from "@/lib/game/home-layout";

// DB の設定との一致は tests/db/furniture-shop.test.ts
describe("家具の一覧（Issue #298・#300【仮】）", () => {
  it("値段は梅 500・竹 1,000・松 1,500。限定は 1 つずつ決めるので値段を持たない", () => {
    expect(Object.values(FURNITURE_GRADES).map((g) => [g.label, g.price])).toEqual([
      ["梅", 500],
      ["竹", 1000],
      ["松", 1500],
      ["限定", null],
    ]);
  });

  it("大きい家具は 6 種で 1 個まで、小さい家具は 6 種で 5 個まで。置けるのは大 6 個・小 20 個", () => {
    const names = (size: string) => FURNITURE_KINDS.filter((k) => k.size === size).map((k) => k.name);
    expect(names("large")).toEqual(["露天風呂", "洗面台", "籐のいす", "たんす", "本棚", "ちゃぶ台"]);
    expect(names("small")).toEqual(["風呂いす", "脱衣かご", "行灯", "花かざり", "のれん", "丸窓"]);
    const { small, large } = FURNITURE_SIZES;
    expect([large.purchaseLimit, large.lastSlot - large.firstSlot + 1]).toEqual([1, 6]);
    expect([small.purchaseLimit, small.lastSlot - small.firstSlot + 1]).toEqual([5, 20]);
    expect(HOME_FURNITURE_MAX).toBe(26);
  });

  it("売るのは梅の 12 品目だけで、識別子は furniture_<種類>_ume。仮の家具とは重ならない", () => {
    expect(FURNITURE_ITEMS).toHaveLength(12);
    expect(FURNITURE_ITEMS.every((f) => /^furniture_[a-z_]+_ume$/.test(f.id) && f.price === 500)).toBe(true);
    const ids = [...FURNITURE_ITEMS.map((f) => f.id), ...PLACEHOLDER_FURNITURE_IDS];
    expect(new Set(ids).size).toBe(16);
  });

  it("絵の台帳（art/furniture.json）の 14 枚を、12 種が過不足なく使う。種類の識別子は絵の id の「-」を「_」にしたもの", () => {
    const art = JSON.parse(readFileSync("art/furniture.json", "utf8")) as { furniture: { id: string }[] };
    expect(FURNITURE_KINDS.flatMap((k) => [...k.artIds] as string[]).sort()).toEqual(art.furniture.map((f) => f.id).sort());
    for (const k of FURNITURE_KINDS.filter((x) => x.kind !== "noren")) expect(k.kind).toBe(k.artIds[0].replaceAll("-", "_"));
  });

  it("冪等キーは、英数字・「-」・「_」の 1〜100 文字", () => {
    for (const ok of ["a", "3f0c1d3e-5b1a-4a53-9a0c-0d6f6f1c2b7a", "x".repeat(100)]) expect(isValidFurniturePurchaseKey(ok)).toBe(true);
    for (const bad of ["", " ", "a b", "a:b", "あ", "abc\n", "x".repeat(101), null, undefined, 1]) expect(isValidFurniturePurchaseKey(bad)).toBe(false);
  });
});
