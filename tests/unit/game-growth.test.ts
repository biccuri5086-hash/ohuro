// お湯わらしの強化の表示用の計算（Issue #288）。DB との一致は tests/db/pet-growth.test.ts
import { describe, expect, it } from "vitest";
import { petLevelFor, petMilestoneCost, petMilestoneState, yunosukeAwakening } from "@/lib/game/growth";

describe("お湯わらしの強化の計算（Issue #288。数値は【仮】）", () => {
  it.each([
    [0, 0, 1],
    [49, 0, 1],
    [50, 0, 2],
    [199, 0, 4],
    [200, 0, 5],
    [10_000, 0, 5], // Lv5 で止まる
    [200, 5, 5],
    [250, 5, 6],
    [449, 5, 9],
    [450, 5, 10],
    [10_000, 5, 10], // Lv10 で止まる
  ])("経験値 %i・超えた節目 %i なら Lv%i", (exp, cleared, level) => {
    expect(petLevelFor(exp, cleared)).toBe(level);
  });

  it("節目の状態: Lv5 は超えられる、Lv10 は準備中、それ以外は育成中", () => {
    expect(petMilestoneState(4, 0)).toBe("growing");
    expect(petMilestoneState(5, 0)).toBe("ready");
    expect(petMilestoneState(5, 5)).toBe("growing");
    expect(petMilestoneState(9, 5)).toBe("growing");
    expect(petMilestoneState(10, 5)).toBe("unavailable");
    expect(petMilestoneCost(5)).toBe(500);
  });

  it("ゆのすけの凸は 10・30・60・100 日で 1 つずつ進み、4 で止まる", () => {
    expect([0, 9, 10, 29, 30, 59, 60, 99, 100, 1000].map(yunosukeAwakening)).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4, 4]);
  });
});
