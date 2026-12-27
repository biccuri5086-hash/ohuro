import { describe, expect, it } from "vitest";
import { formatCoinAmount, formatCoinBalance, formatEarnedCoins, parseCoinAmount } from "@/lib/app/coins";

describe("アプリのコインの表示（Issue #271）", () => {
  it("DB の値（数値・bigint の文字列）を整数にし、読めない値は null にする", () => {
    expect(parseCoinAmount(1000)).toBe(1000);
    expect(parseCoinAmount("1000")).toBe(1000);
    expect(parseCoinAmount(0)).toBe(0);
    expect(parseCoinAmount("-30")).toBe(-30);
    for (const bad of [null, undefined, "", "abc", "1.5", 1.5, Number.NaN, Infinity, "99999999999999999999", {}, []]) {
      expect(parseCoinAmount(bad)).toBeNull();
    }
  });

  it("3 桁ごとに区切る", () => {
    expect([0, 999, 1000, 12345, 1234567, -1000].map(formatCoinAmount)).toEqual(["0", "999", "1,000", "12,345", "1,234,567", "-1,000"]);
  });

  it("残高: 0 枚と、読み込めなかったときを区別する", () => {
    expect(formatCoinBalance(0)).toBe("コイン: 0 枚");
    expect(formatCoinBalance(2000)).toBe("コイン: 2,000 枚");
    expect(formatCoinBalance(null)).toContain("読み込めませんでした");
  });

  it("完了の直後: 台帳の量をそのまま出し、付いていないときは「もらいました」と言わない", () => {
    expect(formatEarnedCoins(1000)).toBe("1,000 コインもらいました。");
    expect(formatEarnedCoins(null)).not.toContain("もらいました");
    expect(formatEarnedCoins(null)).toContain("1 日 1 回分まで");
  });
});
