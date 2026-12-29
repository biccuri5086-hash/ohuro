// 無料ガチャ（Issue #164）の RLS・権限・抽選の規則の検証。
// 残高不足・二重送信・同時実行・ロールバック・他人の履歴の読み書き不可・排出の分布（件数と区間つき）
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GACHA_COST_COINS } from "@/lib/game/gacha";
import { drawGacha } from "@/server/game/gacha";
import { getCoinBalance } from "@/server/game/coins";
import { asRole, asUser, createTestDatabase, type Sql } from "./helpers";

let sql: Sql;
let drop: () => Promise<void>;
const alice = randomUUID();
const bob = randomUUID();

/** 台帳に直接コインを足す（テストの準備。管理者の接続で） */
async function fund(user: string, amount: number, key = randomUUID()): Promise<void> {
  await sql`insert into public.coin_ledger (user_id, amount, reason, idempotency_key) values (${user}, ${amount}, ${"test"}, ${key})`;
}
/** 登録のときに全員へ渡すゆのすけ（Issue #288）の入手の経路。ガチャの所持品を数えるときに除く */
const STARTER = "starter";

async function newUser(): Promise<string> {
  const id = randomUUID();
  await sql`insert into auth.users (id) values (${id})`;
  return id;
}

beforeAll(async () => {
  ({ sql, drop } = await createTestDatabase());
  await sql`insert into auth.users (id) values (${alice}), (${bob})`;
});
afterAll(async () => {
  await drop?.();
});

describe("public.gacha_pool・gacha_draws・draw_gacha（Issue #164）", () => {
  it("2 つのテーブルで RLS が有効で、強制もされている。排出の表はマイグレーションでは空", async () => {
    const rows = await sql`
      select c.relname, c.relrowsecurity, c.relforcerowsecurity from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname in ('gacha_pool', 'gacha_draws') order by c.relname`;
    expect(rows).toEqual([
      { relname: "gacha_draws", relrowsecurity: true, relforcerowsecurity: true },
      { relname: "gacha_pool", relrowsecurity: true, relforcerowsecurity: true },
    ]);
    expect(await sql`select 1 from public.gacha_pool`).toHaveLength(0); // 排出率は未設定（Gate 3 で設計）。本番値を入れていない
  });

  it("排出の表が空のあいだは、コインがあっても抽選を拒否し、何も消費しない", async () => {
    await fund(alice, 100);
    await expect(drawGacha(sql, { userId: alice, idempotencyKey: "empty-1" })).rejects.toThrow(/pool is empty/);
    expect(await getCoinBalance(sql, alice)).toBe(100);
    expect(await sql`select 1 from public.gacha_draws where user_id = ${alice}`).toHaveLength(0);
  });

  describe("排出の表（テスト用の仮の重み）がある場合", () => {
    beforeAll(async () => {
      // テスト用の仮の重み。本番値ではない
      await sql`insert into public.gacha_pool (item_id, weight) values (${"pet_01"}, 70), (${"costume_01"}, 25), (${"furniture_01"}, 5)`;
    });

    it("1 回引くと、コインの消費・所持品の付与・履歴が同時にできる", async () => {
      const u = await newUser();
      await fund(u, 100);
      const r = await drawGacha(sql, { userId: u, idempotencyKey: "d1" });
      expect(r.cost).toBe(GACHA_COST_COINS);
      expect(await getCoinBalance(sql, u)).toBe(100 - GACHA_COST_COINS);
      const items = await sql`select item_id, source from public.user_items where user_id = ${u} and source <> ${STARTER}`;
      expect(items).toEqual([{ item_id: r.itemId, source: "gacha" }]);
      const draws = await sql`select item_id, weight, total_weight, cost from public.gacha_draws where user_id = ${u}`;
      expect(draws).toHaveLength(1);
      expect(draws[0]!.item_id).toBe(r.itemId);
      expect(draws[0]!.total_weight).toBe(100);
      expect([70, 25, 5]).toContain(draws[0]!.weight);
      const ledger = await sql`select amount, reason from public.coin_ledger where user_id = ${u} and reason = ${"gacha"}`;
      expect(ledger).toEqual([{ amount: -GACHA_COST_COINS, reason: "gacha" }]);
    });

    it("残高が足りないときは、抽選せず拒否する（何も変わらない）。ちょうどの残高なら引ける", async () => {
      const u = await newUser();
      await fund(u, GACHA_COST_COINS - 1);
      await expect(drawGacha(sql, { userId: u, idempotencyKey: "short" })).rejects.toThrow(/insufficient coins/);
      expect(await getCoinBalance(sql, u)).toBe(GACHA_COST_COINS - 1);
      expect(await sql`select 1 from public.user_items where user_id = ${u} and source <> ${STARTER}`).toHaveLength(0);
      expect(await sql`select 1 from public.gacha_draws where user_id = ${u}`).toHaveLength(0);
      await fund(u, 1);
      await drawGacha(sql, { userId: u, idempotencyKey: "exact" });
      expect(await getCoinBalance(sql, u)).toBe(0);
    });

    it("同じキーの二重送信は、二重に消費せず、最初の結果を返す（残高が足りなくなった後でも）", async () => {
      const u = await newUser();
      await fund(u, GACHA_COST_COINS);
      const a = await drawGacha(sql, { userId: u, idempotencyKey: "same" });
      const b = await drawGacha(sql, { userId: u, idempotencyKey: "same" });
      expect(b).toEqual(a);
      expect(await getCoinBalance(sql, u)).toBe(0);
      expect(await sql`select 1 from public.user_items where user_id = ${u} and source <> ${STARTER}`).toHaveLength(1);
      expect(await sql`select 1 from public.gacha_draws where user_id = ${u}`).toHaveLength(1);
    });

    it("同時に何度引いても、残高が負にならず、買えた回数だけ引ける", async () => {
      const u = await newUser();
      await fund(u, GACHA_COST_COINS * 2); // 2 回分
      const results = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => drawGacha(sql, { userId: u, idempotencyKey: `c${i}` })));
      const ok = results.filter((r) => r.status === "fulfilled");
      const ng = results.filter((r) => r.status === "rejected");
      expect(ok).toHaveLength(2);
      expect(ng).toHaveLength(6);
      for (const r of ng) expect(String((r as PromiseRejectedResult).reason)).toMatch(/insufficient coins/);
      expect(await getCoinBalance(sql, u)).toBe(0);
      expect(await sql`select 1 from public.user_items where user_id = ${u} and source <> ${STARTER}`).toHaveLength(2);
    });

    it("途中で失敗したら、消費も付与も履歴も残らない（ロールバック）", async () => {
      const u = await newUser();
      await fund(u, 100);
      await sql.unsafe(`
        create function public.test_block_user_items() returns trigger language plpgsql as $$ begin raise exception 'blocked for test'; end; $$;
        create trigger test_block before insert on public.user_items for each row execute function public.test_block_user_items();`);
      try {
        await expect(drawGacha(sql, { userId: u, idempotencyKey: "rb" })).rejects.toThrow(/blocked for test/);
      } finally {
        await sql.unsafe(`drop trigger test_block on public.user_items; drop function public.test_block_user_items();`);
      }
      expect(await getCoinBalance(sql, u)).toBe(100);
      expect(await sql`select 1 from public.gacha_draws where user_id = ${u}`).toHaveLength(0);
      expect(await sql`select 1 from public.user_items where user_id = ${u} and source <> ${STARTER}`).toHaveLength(0);
    });

    it("コインの付与（award_coins）と同時に引いても、残高が負にならない（同じ lock）", async () => {
      const u = await newUser();
      await fund(u, GACHA_COST_COINS);
      const tasks: Promise<unknown>[] = [];
      for (let i = 0; i < 4; i++) tasks.push(drawGacha(sql, { userId: u, idempotencyKey: `m${i}` }).catch(() => "ng"));
      for (let i = 0; i < 4; i++) tasks.push(sql`select public.award_coins(${u}, 5, ${"test"}, ${`aw${i}`})`);
      await Promise.all(tasks);
      expect(await getCoinBalance(sql, u)).toBeGreaterThanOrEqual(0);
    });

    it("消費量が 0 以下・欠けた引数・長すぎるキーは拒否する", async () => {
      await expect(sql`select public.draw_gacha(${alice}, 0, ${"k"})`).rejects.toThrow(/positive/);
      await expect(sql`select public.draw_gacha(${alice}, -30, ${"k"})`).rejects.toThrow(/positive/);
      await expect(sql`select public.draw_gacha(null, 30, ${"k"})`).rejects.toThrow(/required/);
      await expect(sql`select public.draw_gacha(${alice}, 30, ${"x".repeat(101)})`).rejects.toThrow(/invalid idempotency key/);
      await expect(sql`insert into public.gacha_pool (item_id, weight) values (${"pet_02"}, 0)`).rejects.toThrow();
      await expect(sql`insert into public.gacha_pool (item_id, weight) values (${"no_such"}, 1)`).rejects.toThrow();
    });

    it("排出の分布: 3,000 回の結果が、重み（70/25/5）から統計的にずれていない（5 標準偏差の範囲）", async () => {
      const u = await newUser();
      const N = 3000;
      await fund(u, GACHA_COST_COINS * N);
      const rows = await sql<{ item_id: string; n: number }[]>`
        select item_id, count(*)::int as n from (
          select (public.draw_gacha(${u}, ${GACHA_COST_COINS}, 'dist-' || g)).item_id from generate_series(1, ${N}) g
        ) t group by item_id`;
      const counts = Object.fromEntries(rows.map((r) => [r.item_id, r.n]));
      expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(N);
      for (const [item, p] of [
        ["pet_01", 0.7],
        ["costume_01", 0.25],
        ["furniture_01", 0.05],
      ] as const) {
        const observed = (counts[item] ?? 0) / N;
        const sd = Math.sqrt((p * (1 - p)) / N);
        expect(Math.abs(observed - p), `${item}: 期待 ${p}・実測 ${observed}（${counts[item] ?? 0}/${N}）`).toBeLessThan(5 * sd);
      }
      expect(await getCoinBalance(sql, u)).toBe(0);
    });

    it("重みが 1 つだけの表なら、必ずそのアイテムが出る（境界）", async () => {
      await sql`delete from public.gacha_pool`;
      await sql`insert into public.gacha_pool (item_id, weight) values (${"pet_04"}, 1)`;
      const u = await newUser();
      await fund(u, GACHA_COST_COINS * 20);
      for (let i = 0; i < 20; i++) expect((await drawGacha(sql, { userId: u, idempotencyKey: `one${i}` })).itemId).toBe("pet_04");
      // 元に戻す
      await sql`delete from public.gacha_pool`;
      await sql`insert into public.gacha_pool (item_id, weight) values (${"pet_01"}, 70), (${"costume_01"}, 25), (${"furniture_01"}, 5)`;
    });

    it("同じアイテムが続けて出ても拒否しない（重複の扱いは OPEN-4 が未確定。所持品に行が増えるだけ）", async () => {
      await sql`delete from public.gacha_pool`;
      await sql`insert into public.gacha_pool (item_id, weight) values (${"furniture_02"}, 1)`;
      const u = await newUser();
      await fund(u, GACHA_COST_COINS * 2);
      await drawGacha(sql, { userId: u, idempotencyKey: "dup1" });
      await drawGacha(sql, { userId: u, idempotencyKey: "dup2" });
      expect(await sql`select 1 from public.user_items where user_id = ${u} and item_id = ${"furniture_02"}`).toHaveLength(2);
      await sql`delete from public.gacha_pool`;
      await sql`insert into public.gacha_pool (item_id, weight) values (${"pet_01"}, 70), (${"costume_01"}, 25), (${"furniture_01"}, 5)`;
    });

    it("本人だけが自分の履歴を読める。排出の表（排出率）はログインした全員が読める。anon は読めない", async () => {
      const u = await newUser();
      await fund(u, GACHA_COST_COINS);
      await drawGacha(sql, { userId: u, idempotencyKey: "rd" });
      const mine = await asUser(sql, u, (tx) => tx`select user_id from public.gacha_draws`);
      expect(mine).toHaveLength(1);
      expect(mine[0]!.user_id).toBe(u);
      expect(await asUser(sql, bob, (tx) => tx`select 1 from public.gacha_draws where user_id = ${u}`)).toHaveLength(0);
      expect(await asUser(sql, null, (tx) => tx`select 1 from public.gacha_draws`)).toHaveLength(0);
      expect((await asUser(sql, bob, (tx) => tx`select item_id, weight from public.gacha_pool`)).length).toBe(3);
      await expect(asRole(sql, "anon", (tx) => tx`select 1 from public.gacha_draws`)).rejects.toThrow(/permission denied/);
      await expect(asRole(sql, "anon", (tx) => tx`select 1 from public.gacha_pool`)).rejects.toThrow(/permission denied/);
    });

    it("利用者は履歴・排出の表を書き換えられず、抽選の関数も呼べない（クライアントだけで抽選できない）", async () => {
      await expect(asUser(sql, alice, (tx) => tx`select public.draw_gacha(${alice}, 30, ${"hack"})`)).rejects.toThrow(/permission denied/);
      await expect(asRole(sql, "anon", (tx) => tx`select public.draw_gacha(${alice}, 30, ${"hack"})`)).rejects.toThrow(/permission denied/);
      await expect(asUser(sql, alice, (tx) => tx`insert into public.gacha_pool (item_id, weight) values (${"pet_02"}, 1000000)`)).rejects.toThrow(/permission denied/);
      await expect(asUser(sql, alice, (tx) => tx`update public.gacha_pool set weight = 1000000`)).rejects.toThrow(/permission denied/);
      await expect(asUser(sql, alice, (tx) => tx`delete from public.gacha_pool`)).rejects.toThrow(/permission denied/);
      await expect(asUser(sql, alice, (tx) => tx`update public.gacha_draws set item_id = ${"pet_04"}`)).rejects.toThrow(/permission denied/);
      await expect(asUser(sql, alice, (tx) => tx`delete from public.gacha_draws`)).rejects.toThrow(/permission denied/);
      // service_role は呼べる（結果は巻き戻される）
      await fund(alice, GACHA_COST_COINS);
      const ok = await asRole(sql, "service_role", (tx) => tx`select public.draw_gacha(${alice}, ${GACHA_COST_COINS}, ${"svc"}) as r`);
      expect(ok).toHaveLength(1);
    });

    it("アカウントを消すと、履歴も一緒に消える", async () => {
      const u = await newUser();
      await fund(u, GACHA_COST_COINS);
      await drawGacha(sql, { userId: u, idempotencyKey: "del" });
      await sql`delete from auth.users where id = ${u}`;
      expect(await sql`select 1 from public.gacha_draws where user_id = ${u}`).toHaveLength(0);
    });
  });
});
