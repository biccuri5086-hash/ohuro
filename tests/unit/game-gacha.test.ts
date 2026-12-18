import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GACHA_COST_COINS, isValidGachaIdempotencyKey } from "@/lib/game/gacha";
import { drawGacha } from "@/server/game/gacha";

const migration = readFileSync(join(process.cwd(), "supabase", "migrations", "20261218100000_free_gacha.sql"), "utf8");
const code = migration.replace(/--[^\n]*/g, ""); // コメントを除いた SQL だけを見る

function fakeSql(rows: unknown[]) {
  const calls: { text: string; values: unknown[] }[] = [];
  const tag = (strings: TemplateStringsArray, ...values: unknown[]) => {
    calls.push({ text: strings.join("?"), values });
    return Promise.resolve(rows);
  };
  return { sql: tag as unknown as Parameters<typeof drawGacha>[0], calls };
}

describe("無料ガチャの設定値とサーバー側の抽選（Issue #164）", () => {
  it("消費量は仮値の 30 枚（GAME_DESIGN.md 2 章）。冪等キーは 1〜100 文字", () => {
    expect(GACHA_COST_COINS).toBe(30);
    expect(isValidGachaIdempotencyKey("a")).toBe(true);
    expect(isValidGachaIdempotencyKey("x".repeat(100))).toBe(true);
    for (const bad of ["", "x".repeat(101), null, undefined, 5]) expect(isValidGachaIdempotencyKey(bad)).toBe(false);
  });

  it("抽選は DB の関数に、設定値の消費量とキーを渡す（消費量・結果はクライアントから受け取らない）", async () => {
    const { sql, calls } = fakeSql([{ id: "9", item_id: "pet_02", cost: 30 }]);
    const result = await drawGacha(sql, { userId: "u-1", idempotencyKey: "req-1" });
    expect(result).toEqual({ drawId: "9", itemId: "pet_02", cost: 30 });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.text).toContain("public.draw_gacha");
    expect(calls[0]!.values).toEqual(["u-1", GACHA_COST_COINS, "req-1"]);
  });

  it("キーの形が不正なら、DB を呼ぶ前に拒否する。DB が行を返さなければ失敗にする", async () => {
    const { sql, calls } = fakeSql([]);
    await expect(drawGacha(sql, { userId: "u-1", idempotencyKey: "" })).rejects.toThrow(/invalid/);
    expect(calls).toHaveLength(0);
    await expect(drawGacha(sql, { userId: "u-1", idempotencyKey: "k" })).rejects.toThrow(/no row/);
  });

  it("マイグレーションに排出率の値・消費量の値を埋め込んでいない（排出率は未設定。表は空のまま）", () => {
    expect(code).not.toMatch(/insert\s+into\s+public\.gacha_pool/i);
    expect(code).not.toMatch(/\b30\b/);
    expect(code).toMatch(/gen_random_uuid\(\)/); // 乱数は DB（暗号論的な乱数源）
    expect(code).not.toMatch(/\brandom\(\)/); // 予測しやすい random() は使わない
  });

  it("有料の仕組みを作っていない（PAY-4）。重複の扱い（OPEN-4）の処理も入れていない", () => {
    expect(code).not.toMatch(/paid|payment|purchase|price/i);
    expect(code).not.toMatch(/duplicate|pity|refund/i);
  });
});
