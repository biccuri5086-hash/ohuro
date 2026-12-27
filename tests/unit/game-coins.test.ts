import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bathFinishIdempotencyKey, COIN_REASON_BATH_FINISH, COIN_REWARD_BATH_FINISH } from "@/lib/game/coins";
import { awardBathFinishCoins, getCoinBalance } from "@/server/game/coins";

const migration = readFileSync(join(process.cwd(), "supabase", "migrations", "20261217100000_coin_ledger.sql"), "utf8");

/** sql タグ付きテンプレートの代わり。呼ばれた SQL と値を記録し、決めた行を返す */
function fakeSql(rows: unknown[]) {
  const calls: { text: string; values: unknown[] }[] = [];
  const tag = (strings: TemplateStringsArray, ...values: unknown[]) => {
    calls.push({ text: strings.join("?"), values });
    return Promise.resolve(rows);
  };
  return { sql: tag as unknown as Parameters<typeof awardBathFinishCoins>[0], calls };
}

describe("コインの設定値とサーバー側の付与（Issue #162）", () => {
  it("付与量は仮値の 1,000 枚（GAME_DESIGN.md 2 章・D-213-2）で、冪等キーは入浴の記録ごとに決まる", () => {
    expect(COIN_REWARD_BATH_FINISH).toBe(1000);
    expect(bathFinishIdempotencyKey(123)).toBe("bath_record:123");
    expect(bathFinishIdempotencyKey("123")).toBe(bathFinishIdempotencyKey(123n));
    expect(bathFinishIdempotencyKey(1)).not.toBe(bathFinishIdempotencyKey(2));
  });

  it("理由の名前は、DB の check（小文字・数字・_・32 文字まで）に合う", () => {
    expect(COIN_REASON_BATH_FINISH).toMatch(/^[a-z0-9_]{1,32}$/);
  });

  it("付与は DB の関数に、設定値の量とキーを渡す（量はクライアントの入力から受け取らない）", async () => {
    const { sql, calls } = fakeSql([{ id: "7", amount: 1000, created_at: new Date() }]);
    const result = await awardBathFinishCoins(sql, { userId: "u-1", bathRecordId: 55 });
    expect(result).toEqual({ ledgerId: "7", amount: 1000 });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.text).toContain("public.award_coins");
    expect(calls[0]!.values).toEqual(["u-1", COIN_REWARD_BATH_FINISH, COIN_REASON_BATH_FINISH, "bath_record:55", "55"]);
  });

  it("DB が行を返さなければ失敗にする（黙って成功にしない）", async () => {
    const { sql } = fakeSql([]);
    await expect(awardBathFinishCoins(sql, { userId: "u-1", bathRecordId: 1 })).rejects.toThrow(/no row/);
  });

  it("残高は DB の関数の結果を数値にして返す。行が無ければ 0", async () => {
    expect(await getCoinBalance(fakeSql([{ balance: "42" }]).sql, "u-1")).toBe(42);
    expect(await getCoinBalance(fakeSql([]).sql, "u-1")).toBe(0);
  });

  it("マイグレーションに 1 日の上限・付与量の値を埋め込んでいない（上限は未確定。量は呼び出す側が渡す）", () => {
    const code = migration.replace(/--[^\n]*/g, ""); // コメントを除いた SQL だけを見る
    expect(code).not.toMatch(/daily|per_day/i);
    expect(code).not.toMatch(/photo_check/); // 写真チェックの列は読まない（OPEN-1）
    expect(code).toMatch(/idempotency_key/);
  });
});
