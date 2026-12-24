import { afterEach, describe, expect, it, vi } from "vitest";
import { getPublicSignupCount, PUBLIC_COUNT_MIN } from "@/server/waitlist/public-count";

afterEach(() => vi.restoreAllMocks());

describe("LP に出す登録者数（D-233-1）", () => {
  it("30人以上のときだけ、実数をそのまま返す（切り上げ・水増しをしない）", async () => {
    expect(PUBLIC_COUNT_MIN).toBe(30);
    for (const n of [30, 31, 49, 1234]) expect(await getPublicSignupCount(async () => n)).toBe(n);
  });
  it("30人未満は返さない", async () => {
    for (const n of [0, 8, 29]) expect(await getPublicSignupCount(async () => n)).toBeNull();
  });
  it("取得の失敗・時間切れ・数でない値のときは返さず、接続先などをログに出さない", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await getPublicSignupCount(async () => Promise.reject(new Error("connect 203.0.113.9:5432 user=abc")))).toBeNull();
    expect(await getPublicSignupCount(() => { throw new Error("設定なし"); })).toBeNull();
    expect(await getPublicSignupCount(() => new Promise(() => {}), 5)).toBeNull();
    expect(await getPublicSignupCount(async () => Number.NaN)).toBeNull();
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/203\.0\.113\.9|user=abc/);
  });
});
