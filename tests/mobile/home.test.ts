import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { coordinateFromTouch, previewHomeSource } from "../../src/lib/game/home-preview";
import { HOME_COORDINATE_MAX } from "../../src/lib/game/home-layout";

describe("マイホームの操作見本", () => {
  it("家具を置く、動かす、しまう操作が応答に反映される", async () => {
    const source = previewHomeSource();
    const initial = await source.read();
    const item = initial.owned[0]!;
    const placed = await source.place(item, 50, 100, initial);
    const moved = await source.place(item, 100, 200, placed);
    expect(moved.placed).toEqual([{ id: item.id, slot: placed.placed[0]!.slot, x: 100, y: 200 }]);
    expect((await source.remove(moved.placed[0]!)).placed).toEqual([]);
    expect((await previewHomeSource().read()).placed).toEqual([]);
  });
  it("所持していない仮の家具を配置できない", async () => {
    const source = previewHomeSource();
    await expect(source.place({ id: "unknown", itemId: "unknown", name: "" }, 50, 100, await source.read())).rejects.toThrow();
  });
  it("タップ位置を既存の仮座標範囲に収める", () => {
    expect(coordinateFromTouch(200, 100)).toBe(HOME_COORDINATE_MAX);
    expect(coordinateFromTouch(50, 100)).toBe(HOME_COORDINATE_MAX / 2);
    expect(coordinateFromTouch(-10, 100)).toBe(0);
  });
  it("所持・配置の読み書きは本人のサーバー行を使う", () => {
    const src = readFileSync(new URL("../../mobile/src/shared/homeSource.ts", import.meta.url), "utf8");
    expect(src).toContain('.from("user_items")');
    expect(src).toContain('.eq("user_id", userId)');
    expect(src).toContain('.from("home_furniture").insert(');
    expect(src).toContain('.from("home_furniture").update(');
    expect(src).toContain('.from("home_furniture").delete()');
  });
});
