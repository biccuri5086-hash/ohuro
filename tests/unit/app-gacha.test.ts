// アプリのガチャ画面の表示と操作の流れ（Issue #398）
import { describe, expect, it } from "vitest";
import {
  cannotPullReason,
  exchangeChoices,
  exchangeCost,
  formatRate,
  gachaCall,
  gachaOdds,
  newExchangeAttempt,
  newPullAttempt,
  parseGachaItems,
  parseGachaResults,
  parseGachaStatus,
  pityChoices,
  runGachaAttempt,
  type GachaItem,
  type GachaState,
  type GachaStatus,
} from "@/lib/app/gacha";

const status: GachaStatus = {
  shards: 60, totalPulls: 3, pityClaimsAvailable: 0, pullsUntilNextClaim: 97, singleCost: 1000, tenCost: 10000,
  tenResults: 11, pityPulls: 100, exchangeDecorStar1: 10, exchangeDecorStar2: 50, exchangeCostume: 150,
};
const item = (id: string, kind: GachaItem["kind"], stars: number, weight: number, owned = false): GachaItem => ({ id, name: id, kind, stars, weight, owned });
const items = [item("pet", "pet", 3, 6), item("costume", "costume", 2, 48), item("big", "furniture", 2, 8), item("small", "furniture", 1, 27)];
const state: GachaState = { items, status, balance: 5000 };
const reload = async () => state;
const row = { position: 1, item_id: "big", stars: 2, duplicate: false, shards: 0 };

describe("読み取り", () => {
  it("排出の表と所持品から一覧を作る。読めない行があれば全体を失敗にする", () => {
    const pool = [{ item_id: "a", weight: 6, items: { name: "A", kind: "pet", rarity_tier: 3 } }];
    expect(parseGachaItems(pool, [{ item_id: "a" }])).toEqual([{ id: "a", name: "A", kind: "pet", stars: 3, weight: 6, owned: true }]);
    expect(parseGachaItems([...pool, { item_id: "b", weight: 1, items: null }], [])).toBeNull();
  });

  it("状態と結果は、欠けた値があれば null", () => {
    expect(parseGachaStatus({ shards: "1" })).toBeNull();
    expect(parseGachaStatus(null)).toBeNull();
    expect(parseGachaResults([], items)).toBeNull();
    expect(parseGachaResults([{ ...row, stars: null }], items)).toBeNull();
    expect(parseGachaResults([{ ...row, position: 2 }, row], items)!.map((r) => r.position)).toEqual([1, 2]);
  });
});

describe("排出率", () => {
  it("渡された重みから計算し、11 個目は ★2 以上の装飾だけで割り直す", () => {
    expect(gachaOdds(items, false).rows.map((r) => r.rate)).toEqual(["約 6.742%", "約 53.933%", "約 8.989%", "約 30.337%"]);
    const last = gachaOdds(items, true);
    expect(last.rows.map((r) => [r.item.id, r.rate])).toEqual([["big", "100%"]]);
    expect(formatRate(6, 1200)).toBe("0.5%");
    expect(formatRate(8, 1200)).toBe("約 0.667%");
  });
});

describe("交換と天井の対象", () => {
  it("交換は衣装と装飾、天井はお湯わらし ★3 と装飾。持っている品は出さない", () => {
    expect(exchangeChoices(items).map((i) => i.id)).toEqual(["costume", "big", "small"]);
    expect(pityChoices(items).map((i) => i.id)).toEqual(["pet", "big", "small"]);
    expect(pityChoices([item("big", "furniture", 2, 8, true)])).toEqual([]);
    expect(exchangeChoices(items).map((i) => exchangeCost(i, status))).toEqual([150, 50, 10]);
  });
});

describe("送る操作", () => {
  it("送るのは回数か品目と冪等キーだけ", () => {
    const pull = newPullAttempt(10, status);
    expect(gachaCall(pull)).toEqual({ fn: "pull_my_gacha", args: { p_count: 10, p_idempotency_key: pull.key } });
    const exchange = newExchangeAttempt(items[2]!, status);
    expect(gachaCall(exchange)).toEqual({ fn: "exchange_my_gacha_item", args: { p_item_id: "big", p_idempotency_key: exchange.key } });
    expect(newPullAttempt(1, status).key).not.toBe(newPullAttempt(1, status).key);
  });

  it("成功したら、サーバーの結果だけを出す", async () => {
    const r = await runGachaAttempt(newPullAttempt(1, status), async () => ({ data: [row], error: null }), reload, items);
    expect(r).toMatchObject({ settled: true, results: [{ itemId: "big", name: "big", stars: 2 }] });
  });

  it("通信が切れた・応答が読めないときは、確定にせず同じ操作を残す。結果は作らない", async () => {
    for (const call of [async () => ({ error: { message: "fetch failed" } }), async () => Promise.reject(new Error("x")), async () => ({ data: null, error: null })]) {
      const r = await runGachaAttempt(newPullAttempt(1, status), call, reload, items);
      expect(r).toMatchObject({ settled: false, results: null });
      expect(r.message).toContain("二重には減りません");
    }
  });

  it("DB の拒否は確定。ただし再送でのログイン切れは、前の結果が分からないまま", async () => {
    const call = (message: string) => async () => ({ error: { message } });
    const attempt = newPullAttempt(1, status);
    expect((await runGachaAttempt(attempt, call("insufficient coins"), reload, items)).settled).toBe(true);
    expect((await runGachaAttempt(attempt, call("not authenticated"), reload, items)).settled).toBe(true);
    expect((await runGachaAttempt({ ...attempt, sent: true }, call("not authenticated"), reload, items)).settled).toBe(false);
  });

  it("交換は、応答が無くても持ち物に入っていれば確定にする", async () => {
    const attempt = newExchangeAttempt(items[2]!, status);
    const after = async () => ({ ...state, items: [{ ...items[2]!, owned: true }] });
    expect((await runGachaAttempt(attempt, async () => ({ error: {} }), after, items)).settled).toBe(true);
  });

  it("コインが足りない・残高が読めないときは理由を出す", () => {
    expect(cannotPullReason(1000, 999)).toContain("1 足りない");
    expect(cannotPullReason(1000, null)).not.toBeNull();
    expect(cannotPullReason(1000, 1000)).toBeNull();
  });
});
