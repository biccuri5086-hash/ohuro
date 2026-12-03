import { describe, expect, it } from "vitest";
import { hasReachedHalf } from "@/lib/analytics/scroll";
import { CLIENT_EVENT_NAMES, isClientEventName } from "@/lib/analytics/events";

describe("50% スクロールの判定", () => {
  it("（スクロール位置 ÷ スクロールできる量）が 50% 以上で true", () => {
    // ページ 3000px・画面 800px → スクロールできる量 2200px、50% は 1100px
    expect(hasReachedHalf(1099, 3000, 800)).toBe(false);
    expect(hasReachedHalf(1100, 3000, 800)).toBe(true);
    expect(hasReachedHalf(2200, 3000, 800)).toBe(true);
  });

  it("スクロールできないページ・不正な値は false", () => {
    expect(hasReachedHalf(0, 700, 800)).toBe(false);
    expect(hasReachedHalf(0, 800, 800)).toBe(false);
    expect(hasReachedHalf(Number.NaN, 3000, 800)).toBe(false);
    expect(hasReachedHalf(100, Number.POSITIVE_INFINITY, 800)).toBe(false);
  });
});

describe("ブラウザから送れるイベント名", () => {
  it("本気度のイベントを含み、サーバー専用のイベントは含まない", () => {
    for (const n of ["lp_view", "scroll_50", "cta_click", "form_view", "form_start", "form_submit"]) expect(isClientEventName(n)).toBe(true);
    for (const n of ["signup_created", "signup_confirmed", "scroll_75", "", 1, null]) expect(isClientEventName(n)).toBe(false);
    expect(new Set(CLIENT_EVENT_NAMES).size).toBe(CLIENT_EVENT_NAMES.length);
  });
});
