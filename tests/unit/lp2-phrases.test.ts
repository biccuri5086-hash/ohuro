import { describe, expect, it } from "vitest";
import { splitPhrases } from "@/components/lp2/phrases";

describe("日本語のまとまり分け（改行の位置）", () => {
  it("つなげると元の文と同じ（文字は増えも減りもしない）", () => {
    for (const t of [
      "お風呂に入る動作をサポートできればという思いから、このボーナスを用意しています。",
      "コインは25％アップ（1.25倍）で考えています（仮の値で、変わる場合があります）。",
      "写真は集めません。サーバーにも、外部のAIにも送りません。端末の外に出しません。",
      "",
      "あ",
    ]) {
      expect(splitPhrases(t).join("")).toBe(t);
    }
  });

  it("助詞のあとで、次が漢字・カタカナ・英数字のときに区切る（ひらがなが続くときは区切らない）", () => {
    expect(splitPhrases("お風呂に入る動作をサポートできればという思いから、")).toEqual([
      "お風呂に",
      "入る動作を",
      "サポートできればという思いから、",
    ]);
    expect(splitPhrases("端末の外に出しません")).toEqual(["端末の", "外に", "出しません"]);
  });

  it("「）」のあとの助詞（で・は）を、かっこから離さない", () => {
    expect(splitPhrases("25％アップ（1.25倍）で考えています")).toEqual(["25％アップ", "（1.25倍）で", "考えています"]);
    // どのまとまりも、助詞で始まらない
    for (const t of ["（1.25倍）で考える", "（予定）は変わる", "（仮）の値"]) {
      for (const part of splitPhrases(t)) expect(part).not.toMatch(/^[ではのがをにと]/);
    }
  });

  it("「）」のあとの句読点を、かっこから離さない（行頭に「。」が来ない）", () => {
    for (const t of ["（変わる場合があります）。止めたいときは", "（仮）、予定です", "「あわのまゆ」。使おう"]) {
      expect(splitPhrases(t).join("")).toBe(t);
      for (const part of splitPhrases(t)) expect(part).not.toMatch(/^[。、！？）」]/);
    }
  });

  it("英数字・数字の途中では区切らない", () => {
    const parts = splitPhrases("月額590円の予定。AIにも送りません。1.25倍です");
    expect(parts.some((p) => p.includes("590円"))).toBe(true);
    expect(parts.some((p) => p.includes("1.25倍"))).toBe(true);
    expect(parts.some((p) => p.includes("AI"))).toBe(true);
  });
});
