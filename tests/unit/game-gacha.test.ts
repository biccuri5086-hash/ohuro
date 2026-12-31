import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GACHA_COSTUMES, GACHA_DECORATIONS, GACHA_SETTINGS, isValidGachaIdempotencyKey } from "@/lib/game/gacha";
import { claimGachaPity, exchangeGachaItem, getGachaStatus, pullGacha } from "@/server/game/gacha";

const migration = readFileSync(join(process.cwd(), "supabase", "migrations", "20261231090000_gacha_catalog.sql"), "utf8");
const backgrounds = readFileSync(join(process.cwd(), "supabase", "migrations", "20261231100000_gacha_backgrounds.sql"), "utf8");
const code = `${migration}\n${backgrounds}`.replace(/--[^\n]*/g, ""); // コメントを除いた SQL だけを見る

function fakeSql(rows: unknown[]) {
  const calls: { text: string; values: unknown[] }[] = [];
  const tag = (strings: TemplateStringsArray, ...values: unknown[]) => {
    calls.push({ text: strings.join("?"), values });
    return Promise.resolve(rows);
  };
  return { sql: tag as unknown as Parameters<typeof pullGacha>[0], calls };
}

describe("無料ガチャの設定値とサーバー側の抽選（Issue #164・#382）", () => {
  it("費用・かけら・天井は D-380-1 の仮値。冪等キーは 1〜100 文字", () => {
    expect(GACHA_SETTINGS).toEqual({
      singleCost: 1000,
      tenCost: 10000,
      tenResults: 11,
      pityPulls: 100,
      shards: { 1: 1, 2: 5, 3: 10 },
      exchange: { decorStar1: 10, decorStar2: 50, costume: 150 },
    });
    expect(isValidGachaIdempotencyKey("a")).toBe(true);
    expect(isValidGachaIdempotencyKey("x".repeat(100))).toBe(true);
    for (const bad of ["", "x".repeat(101), null, undefined, 5]) expect(isValidGachaIdempotencyKey(bad)).toBe(false);
  });

  it("装飾は 6 テーマ × 9 品の 54 点（★2 が 30 点・★1 が 24 点。背景は 6 点で ★2）、衣装は 5 着。識別子は重ならない", () => {
    expect(GACHA_DECORATIONS).toHaveLength(54);
    expect(GACHA_DECORATIONS.filter((d) => d.stars === 2)).toHaveLength(30);
    const backgroundList = GACHA_DECORATIONS.filter((d) => d.id.endsWith("_haikei"));
    expect(backgroundList).toHaveLength(6);
    expect(backgroundList.every((d) => d.stars === 2)).toBe(true);
    expect(GACHA_DECORATIONS.filter((d) => d.stars === 1)).toHaveLength(24);
    expect(GACHA_COSTUMES).toHaveLength(5);
    expect(new Set([...GACHA_DECORATIONS, ...GACHA_COSTUMES].map((i) => i.id)).size).toBe(59);
  });

  it("抽選は DB の関数に、回数とキーだけを渡す（消費量・結果はクライアントから受け取らない）", async () => {
    const { sql, calls } = fakeSql([{ position: 1, item_id: "pet_ryuusei", stars: 3, duplicate: false, shards: 0 }]);
    const result = await pullGacha(sql, { userId: "u-1", count: 1, idempotencyKey: "req-1" });
    expect(result).toEqual([{ position: 1, itemId: "pet_ryuusei", stars: 3, duplicate: false, shards: 0 }]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.text).toContain("public.pull_gacha");
    expect(calls[0]!.values).toEqual(["u-1", 1, "req-1"]);
  });

  it("交換・天井・状態も DB の関数を呼ぶだけで、費用は渡さない", async () => {
    const ex = fakeSql([{ item_id: "decor_yuzu_andon", shards_spent: 10 }]);
    expect(await exchangeGachaItem(ex.sql, { userId: "u", itemId: "decor_yuzu_andon", idempotencyKey: "e" })).toEqual({
      itemId: "decor_yuzu_andon",
      shardsSpent: 10,
    });
    expect(ex.calls[0]!.values).toEqual(["u", "decor_yuzu_andon", "e"]);
    const pity = fakeSql([{ item_id: "pet_ryuusei" }]);
    expect(await claimGachaPity(pity.sql, { userId: "u", itemId: "pet_ryuusei", idempotencyKey: "p" })).toEqual({ itemId: "pet_ryuusei" });
    expect(pity.calls[0]!.values).toEqual(["u", "pet_ryuusei", "p"]);
    const st = fakeSql([{ shards: "3", total_pulls: "11", pity_claims_available: "0", pulls_until_next_claim: "89" }]);
    expect(await getGachaStatus(st.sql, "u")).toEqual({ shards: 3, totalPulls: 11, pityClaimsAvailable: 0, pullsUntilNextClaim: 89 });
  });

  it("キーの形が不正なら、DB を呼ぶ前に拒否する。DB が行を返さなければ失敗にする", async () => {
    const { sql, calls } = fakeSql([]);
    await expect(pullGacha(sql, { userId: "u-1", count: 1, idempotencyKey: "" })).rejects.toThrow(/invalid/);
    await expect(exchangeGachaItem(sql, { userId: "u-1", itemId: "x", idempotencyKey: "" })).rejects.toThrow(/invalid/);
    await expect(claimGachaPity(sql, { userId: "u-1", itemId: "x", idempotencyKey: "" })).rejects.toThrow(/invalid/);
    expect(calls).toHaveLength(0);
    await expect(pullGacha(sql, { userId: "u-1", count: 10, idempotencyKey: "k" })).rejects.toThrow(/no row/);
  });

  it("乱数は DB の暗号論的な乱数源から取る。予測しやすい random() は使わない", () => {
    expect(code).toMatch(/gen_random_uuid\(\)/);
    expect(code).not.toMatch(/\brandom\(\)/);
  });

  it("有料の仕組みを作っていない（PAY-4）", () => {
    expect(code).not.toMatch(/paid|payment|purchase|price/i);
  });
});
