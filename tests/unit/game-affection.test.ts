// お湯わらしの好感度の設定値と段階の計算（Issue #334・D-329-1）。DB との一致は tests/db/pet-affection.test.ts
import { describe, expect, it } from "vitest";
import {
  AFFECTION_BATH_POINTS,
  AFFECTION_MAX_POINTS,
  AFFECTION_MAX_STAGE,
  AFFECTION_STAGE_THRESHOLDS,
  AFFECTION_TOUCH_DAILY_LIMIT,
  AFFECTION_TOUCH_POINTS,
  affectionStage,
  TOUCH_COIN_DAILY_LIMIT,
  TOUCH_COIN_DAILY_MAX,
  TOUCH_COIN_REWARD,
} from "@/lib/game/affection";
import { COIN_REWARD_BATH_FINISH } from "@/lib/game/coins";

describe("好感度の設定【仮】", () => {
  it("入浴 +10（1 日 1 回）、なでる +1・1 体ごとに 1 日 5 回、段階は 0・15・60・180・450", () => {
    expect(AFFECTION_BATH_POINTS).toBe(10);
    expect(AFFECTION_TOUCH_POINTS).toBe(1);
    expect(AFFECTION_TOUCH_DAILY_LIMIT).toBe(5);
    expect(AFFECTION_STAGE_THRESHOLDS).toEqual([0, 15, 60, 180, 450]);
    expect(AFFECTION_MAX_STAGE).toBe(5);
    expect(AFFECTION_MAX_POINTS).toBe(450);
  });

  it("1 体をなでる 1 日の合計は、入浴 1 回より少ない（なでるが入浴の代わりにならない）", () => {
    expect(AFFECTION_TOUCH_POINTS * AFFECTION_TOUCH_DAILY_LIMIT).toBeLessThan(AFFECTION_BATH_POINTS);
  });

  it("毎日その子と入浴し、その子をなでるを上限まで行うと、ちょうど 30 日で最大の段階に届く", () => {
    const perDay = AFFECTION_BATH_POINTS + AFFECTION_TOUCH_POINTS * AFFECTION_TOUCH_DAILY_LIMIT;
    expect(affectionStage(perDay * 29)).toBe(AFFECTION_MAX_STAGE - 1);
    expect(affectionStage(perDay * 30)).toBe(AFFECTION_MAX_STAGE);
    // 最初の段階は 1 日目に上がる
    expect(affectionStage(perDay)).toBe(2);
  });
});

describe("段階の計算", () => {
  it("区切りの値で段階が上がる", () => {
    const cases: [number, number][] = [
      [0, 1],
      [14, 1],
      [15, 2],
      [59, 2],
      [60, 3],
      [179, 3],
      [180, 4],
      [449, 4],
      [450, 5],
      [10_000, 5],
    ];
    for (const [points, stage] of cases) expect([points, affectionStage(points)]).toEqual([points, stage]);
  });

  it("負の値・数でない値は「はじめ」として扱う", () => {
    expect(affectionStage(-1)).toBe(1);
    expect(affectionStage(Number.NaN)).toBe(1);
  });

  it("値が増えると、段階は下がらない", () => {
    let last = 1;
    for (let points = 0; points <= 600; points++) {
      const stage = affectionStage(points);
      expect(stage).toBeGreaterThanOrEqual(last);
      last = stage;
    }
  });
});

describe("なでるのコインの設定【仮】（Issue #347・D-337-3）", () => {
  it("1 回 10・全部の子の合計で 1 日 3 回。1 日の最大 30 は入浴のコインの 10 分の 1 以下", () => {
    expect([TOUCH_COIN_REWARD, TOUCH_COIN_DAILY_LIMIT, TOUCH_COIN_DAILY_MAX]).toEqual([10, 3, 30]);
    expect(TOUCH_COIN_DAILY_MAX * 10).toBeLessThanOrEqual(COIN_REWARD_BATH_FINISH);
  });

  it("コインが付く回数は、1 体の好感度の回数（5）より多くしない（好感度の回数は変えない）", () => {
    expect(TOUCH_COIN_DAILY_LIMIT).toBeLessThanOrEqual(AFFECTION_TOUCH_DAILY_LIMIT);
  });
});
