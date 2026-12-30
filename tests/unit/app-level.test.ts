// アプリのレベルのごほうびの文（Issue #318）
import { describe, expect, it } from "vitest";
import { earnedLevelRewardMessage } from "@/lib/app/level";

describe("earnedLevelRewardMessage", () => {
  it("湯の花だけのレベルと、コインもあるレベル", () => {
    expect(earnedLevelRewardMessage([{ level: 2, coins: 0, yunohana: 3 }])).toBe(
      "プレイヤーレベルが 2 になりました。ごほうび: 湯の花 3 個。",
    );
    expect(earnedLevelRewardMessage([{ level: 5, coins: 1000, yunohana: 10 }])).toBe(
      "プレイヤーレベルが 5 になりました。ごほうび: コイン 1,000と湯の花 10 個。",
    );
  });

  it("一度に何レベルも上がったら、いちばん上のレベルと合計を出す", () => {
    expect(
      earnedLevelRewardMessage([
        { level: 5, coins: 1000, yunohana: 10 },
        { level: 6, coins: "0", yunohana: "3" },
      ]),
    ).toBe("プレイヤーレベルが 6 になりました。ごほうび: コイン 1,000と湯の花 13 個。");
  });

  it("行が無い・読めない値があるときは何も出さない（少ない量を出さない）", () => {
    expect(earnedLevelRewardMessage([])).toBeNull();
    expect(
      earnedLevelRewardMessage([
        { level: 2, coins: 0, yunohana: 3 },
        { level: 3, coins: 0, yunohana: null },
      ]),
    ).toBeNull();
  });
});
