// お湯わらしの強化の表示用の計算（Issue #288）。DB との一致は tests/db/pet-growth.test.ts
import { describe, expect, it } from "vitest";
import { PET_MILESTONES, petExpToNext, petLevelFor, petMilestoneCost, petMilestoneState, petTotalExpFor, yunosukeAwakening } from "@/lib/game/growth";
import { playerLevelReward, playerLevelState } from "@/lib/game/player";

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
    [579, 10, 11], // Lv11 からは 80 ずつ
    [580, 10, 12],
    [18_179, 95, 99],
    [18_180, 95, 100],
    [99_999, 95, 100],
  ])("経験値 %i・超えた節目 %i なら Lv%i", (exp, cleared, level) => {
    expect(petLevelFor(exp, cleared)).toBe(level);
  });

  it("節目の状態: 5 の倍数で超えられ、Lv100 は最高、それ以外は育成中", () => {
    expect(petMilestoneState(4, 0)).toBe("growing");
    expect(petMilestoneState(5, 0)).toBe("ready");
    expect(petMilestoneState(5, 5)).toBe("growing");
    expect(petMilestoneState(9, 5)).toBe("growing");
    expect(petMilestoneState(10, 5)).toBe("ready");
    expect(petMilestoneState(95, 90)).toBe("ready");
    expect(petMilestoneState(100, 95)).toBe("max");
    expect(petMilestoneCost(5)).toEqual({ level: 5, coins: 500, materials: {} });
    expect(petMilestoneCost(100)).toBeNull();
  });

  it("要る経験値は 10 レベルごとに 30 ずつ増え、Lv100 までの合計は 18,180（#309）", () => {
    expect([1, 10, 11, 20, 21, 90, 91, 99].map(petExpToNext)).toEqual([50, 50, 80, 80, 110, 290, 320, 320]);
    expect(petTotalExpFor(100)).toBe(18_180);
  });

  it("節目の合計は 95,000 コイン・湯の花 2,610・湯玉 675・湯の結晶 120（D-286-3）", () => {
    const sum = (of: (m: (typeof PET_MILESTONES)[number]) => number | undefined) => PET_MILESTONES.reduce((n, m) => n + (of(m) ?? 0), 0);
    expect(PET_MILESTONES.map((m) => m.level)).toEqual(Array.from({ length: 19 }, (_, i) => (i + 1) * 5));
    expect([sum((m) => m.coins), sum((m) => m.materials.yunohana), sum((m) => m.materials.yudama), sum((m) => m.materials.yunokessho)]).toEqual([
      95_000, 2610, 675, 120,
    ]);
  });

  it("プレイヤーレベルは 1 から始まり、300 ごとに 1 上がる（#309）", () => {
    // レベル 1→5 は 100 ごと、5 から先は 300 ごと（D-316-1）
    expect([0, 99, 100, 399, 400, 699, 700, 1900, 3400, 4900].map((exp) => playerLevelState(exp).level)).toEqual([
      1, 1, 2, 4, 5, 5, 6, 10, 15, 20,
    ]);
    expect([0, 99, 100, 399, 400, 500, 700].map((exp) => playerLevelState(exp).expToNext)).toEqual([100, 1, 100, 1, 300, 200, 300]);
  });

  it("ゆのすけの凸は 10・30・60・100 日で 1 つずつ進み、4 で止まる", () => {
    expect([0, 9, 10, 29, 30, 59, 60, 99, 100, 1000].map(yunosukeAwakening)).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4, 4]);
  });
});

describe("レベルが上がったときのごほうび（#318）", () => {
  it("毎回は湯の花 3 個。5 の倍数はコイン 1,000 と湯の花 10 個（3 個は足さない）", () => {
    expect([2, 4, 5, 6, 10, 11].map(playerLevelReward)).toEqual(
      [3, 3, 10, 3, 10, 3].map((yunohana) => ({ coins: yunohana === 10 ? 1000 : 0, yunohana })),
    );
  });
});
