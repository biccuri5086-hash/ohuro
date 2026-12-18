import { describe, expect, it } from "vitest";
import { HOME_COORDINATE_MIN, HOME_COORDINATE_MAX, HOME_FURNITURE_MAX, isHomeCoordinate, isHomeFurnitureSlot } from "@/lib/game/home-layout";

describe("マイホームの設定値【仮】", () => {
  it("座標は範囲内の整数のみ", () => {
    for (const value of [HOME_COORDINATE_MIN, 1, HOME_COORDINATE_MAX]) expect(isHomeCoordinate(value)).toBe(true);
    for (const value of [HOME_COORDINATE_MIN - 1, HOME_COORDINATE_MAX + 1, 1.5, NaN, Infinity, "1", null]) {
      expect(isHomeCoordinate(value)).toBe(false);
    }
  });

  it("配置枠は 1 から上限までの整数のみ", () => {
    for (const value of [1, HOME_FURNITURE_MAX]) expect(isHomeFurnitureSlot(value)).toBe(true);
    for (const value of [0, HOME_FURNITURE_MAX + 1, 1.5, NaN, "1", null]) expect(isHomeFurnitureSlot(value)).toBe(false);
  });
});
