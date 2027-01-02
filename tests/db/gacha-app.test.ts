// アプリのガチャ画面の呼び口（Issue #398）の権限・RLS・本人確認の検証。抽選・交換・天井の規則は free-gacha.test.ts
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isLastDrawTarget, parseGachaItems, parseGachaResults, parseGachaStatus } from "@/lib/app/gacha";
import { GACHA_SETTINGS } from "@/lib/game/gacha";
import { asRole, asUser, createTestDatabase, type Sql } from "./helpers";

const FUNCTIONS = [
  "my_gacha_status()",
  "pull_my_gacha(integer, text)",
  "exchange_my_gacha_item(text, text)",
  "claim_my_gacha_pity(text, text)",
];

let sql: Sql;
let drop: () => Promise<void>;

async function newUser(coins = 0): Promise<string> {
  const id = randomUUID();
  await sql`insert into auth.users (id) values (${id})`;
  if (coins > 0) {
    await sql`insert into public.coin_ledger (user_id, amount, reason, idempotency_key) values (${id}, ${coins}, 'test', ${randomUUID()})`;
  }
  return id;
}

/** 確定させて実行する（asUser は巻き戻すので、引いた結果を後で読むテスト用） */
async function commitAs<T>(userId: string, fn: (tx: Sql) => Promise<T>): Promise<T> {
  return (await sql.begin(async (tx) => {
    await tx`select set_config('request.jwt.claim.sub', ${userId}, true)`;
    await tx.unsafe("set local role authenticated");
    return fn(tx as unknown as Sql);
  })) as T;
}

const balance = async (user: string) =>
  Number((await sql`select coalesce(sum(amount), 0) as n from public.coin_ledger where user_id = ${user}`)[0]!.n);

beforeAll(async () => {
  ({ sql, drop } = await createTestDatabase());
});
afterAll(async () => {
  await drop?.();
});

describe("実行権限", () => {
  it("呼び口は authenticated だけ。anon は呼べない。利用者の id を受け取る関数は service_role のまま", async () => {
    for (const fn of FUNCTIONS) {
      const [row] = await sql`select
        has_function_privilege('authenticated', ${"public." + fn}, 'execute') as auth,
        has_function_privilege('anon', ${"public." + fn}, 'execute') as anon,
        (select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = ${"public." + fn}::regprocedure) as fixed`;
      expect(row, fn).toEqual({ auth: true, anon: false, fixed: true });
    }
    for (const fn of ["pull_gacha(uuid, integer, text)", "exchange_gacha_item(uuid, text, text)", "claim_gacha_pity(uuid, text, text)", "gacha_status(uuid)", "gacha_settings()"]) {
      const [row] = await sql`select has_function_privilege('authenticated', ${"public." + fn}, 'execute') as auth`;
      expect(row!.auth, fn).toBe(false);
    }
  });

  it("anon は呼べない", async () => {
    await expect(asRole(sql, "anon", (tx) => tx`select * from public.pull_my_gacha(1, 'k')`)).rejects.toThrow(/permission denied/);
  });

  it("利用者が分からないときは、どの呼び口も何もせず拒否する", async () => {
    for (const call of [
      "select * from public.my_gacha_status()",
      "select * from public.pull_my_gacha(1, 'k')",
      "select * from public.exchange_my_gacha_item('decor_yuzu_andon', 'k')",
      "select * from public.claim_my_gacha_pity('decor_yuzu_andon', 'k')",
    ]) {
      await expect(asUser(sql, null, (tx) => tx.unsafe(call)), call).rejects.toThrow(/not authenticated/);
    }
  });
});

describe("本人の分だけを引き、読む", () => {
  it("引くと本人のコインだけが減る。同じキーの再送は二重に引かず、同じ結果。他の人には記録が見えない", async () => {
    const alice = await newUser(GACHA_SETTINGS.singleCost * 2);
    const bob = await newUser(GACHA_SETTINGS.singleCost);
    const first = await commitAs(alice, (tx) => tx`select * from public.pull_my_gacha(1, 'same')`);
    const again = await commitAs(alice, (tx) => tx`select * from public.pull_my_gacha(1, 'same')`);
    expect(again.map((r) => r.id)).toEqual(first.map((r) => r.id));
    expect(await balance(alice)).toBe(GACHA_SETTINGS.singleCost);
    expect(await balance(bob)).toBe(GACHA_SETTINGS.singleCost);
    expect(first[0]!.user_id).toBe(alice);

    // 同じキーでも、他の人の操作は別の操作になる（他人の結果は返らない）
    const other = await commitAs(bob, (tx) => tx`select * from public.pull_my_gacha(1, 'same')`);
    expect(other[0]!.user_id).toBe(bob);

    for (const table of ["gacha_pulls", "gacha_pull_items", "user_items", "coin_ledger"]) {
      const rows = await asUser(sql, bob, (tx) => tx.unsafe(`select distinct user_id from public.${table}`));
      expect(rows.map((r) => r.user_id), table).toEqual([bob]);
    }
    const [status] = await asUser(sql, bob, (tx) => tx`select * from public.my_gacha_status()`);
    expect(parseGachaStatus(status)).toMatchObject({ totalPulls: 1, shards: 0, pullsUntilNextClaim: GACHA_SETTINGS.pityPulls - 1 });
  });

  it("状態は、DB の費用・回数・かけらの量を返す", async () => {
    const user = await newUser();
    const [row] = await asUser(sql, user, (tx) => tx`select * from public.my_gacha_status()`);
    expect(parseGachaStatus(row)).toEqual({
      shards: 0,
      totalPulls: 0,
      pityClaimsAvailable: 0,
      pullsUntilNextClaim: GACHA_SETTINGS.pityPulls,
      singleCost: GACHA_SETTINGS.singleCost,
      tenCost: GACHA_SETTINGS.tenCost,
      tenResults: GACHA_SETTINGS.tenResults,
      pityPulls: GACHA_SETTINGS.pityPulls,
      exchangeDecorStar1: GACHA_SETTINGS.exchange.decorStar1,
      exchangeDecorStar2: GACHA_SETTINGS.exchange.decorStar2,
      exchangeCostume: GACHA_SETTINGS.exchange.costume,
    });
  });

  it("排出の表と品目は利用者が読めて、11 個目の率の分母は抽選の記録と同じ。応答はアプリで読める", async () => {
    const user = await newUser(GACHA_SETTINGS.tenCost);
    const pool = await asUser(sql, user, (tx) => tx`
      select p.item_id, p.weight, json_build_object('name', i.name, 'kind', i.kind, 'rarity_tier', i.rarity_tier) as items
      from public.gacha_pool p join public.items i on i.id = p.item_id`);
    const items = parseGachaItems(pool as unknown as { item_id: unknown; weight: unknown; items: unknown }[], [])!;
    const rows = await commitAs(user, (tx) => tx`select * from public.pull_my_gacha(10, 'ten')`);
    const total = items.reduce((a, i) => a + i.weight, 0);
    const last = items.filter(isLastDrawTarget).reduce((a, i) => a + i.weight, 0);
    expect(rows.map((r) => r.total_weight)).toEqual([...Array(10).fill(total), last]);
    expect(parseGachaResults([...rows], items)).toHaveLength(GACHA_SETTINGS.tenResults);
  });

  it("他の人のかけら・天井は使えない（持っていない人は拒否され、何も変わらない）", async () => {
    const user = await newUser();
    await expect(commitAs(user, (tx) => tx`select * from public.exchange_my_gacha_item('decor_yuzu_andon', 'x')`)).rejects.toThrow(/insufficient shards/);
    await expect(commitAs(user, (tx) => tx`select * from public.claim_my_gacha_pity('decor_yuzu_andon', 'y')`)).rejects.toThrow(/no pity claim available/);
    expect(await sql`select 1 from public.gacha_exchanges where user_id = ${user}`).toHaveLength(0);
  });
});
