import { describe, expect, it } from "vitest";
import { earnedCoinsMessage, formatCoins, parseCoinValue } from "@/lib/app/coins";

describe("アプリのコインの表示（Issue #271）", () => {
  it("DB の値（数値・bigint の文字列）を整数にし、読めない値は null にする（0 と取り違えない）", () => {
    expect(parseCoinValue(1000)).toBe(1000);
    expect(parseCoinValue("12000")).toBe(12000);
    expect(parseCoinValue(0)).toBe(0);
    for (const bad of [null, undefined, "", "abc", "1.5", 1.5, Number.NaN, "99999999999999999999", {}]) {
      expect(parseCoinValue(bad)).toBeNull();
    }
  });

  it("3 桁ごとに区切る", () => {
    expect([0, 999, 1000, 1234567, -1000].map(formatCoins)).toEqual(["0", "999", "1,000", "1,234,567", "-1,000"]);
  });

  it("台帳の行の量をそのまま出す（設定値を出さない）", () => {
    expect(earnedCoinsMessage(1000)).toBe("この入浴で 1,000 コインをもらいました。");
    expect(earnedCoinsMessage(700)).toContain("700 コイン");
  });

  it("その記録に付いた行が無いときは「もらった」と言わず、責めない・焦らせない", () => {
    const text = earnedCoinsMessage(null);
    expect(text).not.toMatch(/もらいました|もらった/);
    expect(text).toContain("1 日 1 回分まで");
    for (const word of ["遅", "サボ", "損", "急", "今すぐ", "残念"]) expect(text).not.toContain(word);
  });
});
