// 家具をコインで買う・部屋に置ける数（Issue #300。決めた内容は Issue #298）の DB 側の検証。
// 設定の一致・購入・拒否・再送・同時の購入・巻き戻し・権限・大 6 個と小 20 個の枠・適用前の配置
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import {
  FURNITURE_GRADES,
  FURNITURE_ITEMS,
  FURNITURE_KINDS,
  FURNITURE_SIZES,
  PLACEHOLDER_FURNITURE_IDS,
} from "@/lib/game/furniture";
import { HOME_FURNITURE_MAX } from "@/lib/game/home-layout";
import { drawGacha } from "@/server/game/gacha";
import { asRole, asUser, createTestDatabase, type Sql } from "./helpers";

const MIGRATION = "20261228090000_furniture_shop.sql";
const LARGE = "furniture_tansu_ume";
const SMALL = "furniture_andon_ume";
const UME = FURNITURE_GRADES.ume.price;
const SETTING_TABLES = ["furniture_grades", "furniture_sizes", "furniture_kinds", "furniture_items"];
const LARGE_IDS = FURNITURE_ITEMS.filter((f) => f.size === "large").map((f) => f.id);

let sql: Sql;
let drop: () => Promise<void>;

beforeAll(async () => {
  ({ sql, drop } = await createTestDatabase());
});
afterAll(async () => {
  await drop?.();
});

async function newUser(coins = 0, db: Sql = sql): Promise<string> {
  const id = randomUUID();
  await db`insert into auth.users (id) values (${id})`;
  if (coins > 0) await db`select public.award_coins(${id}, ${coins}, 'test', ${randomUUID()})`;
  return id;
}

/** 本人として実行し、確定する（asUser は巻き戻すため、同時実行・再送の確認にはこちらを使う） */
async function commitAsUser<T>(userId: string, fn: (tx: postgres.TransactionSql) => Promise<T>, db: Sql = sql): Promise<T> {
  return (await db.begin(async (tx) => {
    await tx.unsafe("set local role authenticated");
    await tx`select set_config('request.jwt.claim.sub', ${userId}, true)`;
    return fn(tx);
  })) as T;
}

const buy = (userId: string, itemId: string | null, key: string | null = randomUUID()) =>
  commitAsUser(userId, async (tx) => (await tx`select * from public.purchase_furniture(${itemId}, ${key})`)[0]!);

/** 残高・購入で増える行のすべて（ゆのすけは除く） */
async function state(userId: string) {
  const [b] = await sql`select public.coin_balance(${userId})::int as n`;
  const items = await sql`select item_id, source from public.user_items where user_id = ${userId} and source <> 'starter' order by id`;
  const [l] = await sql`select count(*)::int as n from public.coin_ledger where user_id = ${userId} and reason = 'furniture'`;
  const [p] = await sql`select count(*)::int as n from public.furniture_purchases where user_id = ${userId}`;
  return { balance: b!.n as number, items: items.map((r) => r.item_id as string), spends: l!.n as number, purchases: p!.n as number };
}

const messagesOf = (results: PromiseSettledResult<unknown>[]) =>
  results.filter((r) => r.status === "rejected").map((r) => (r.reason as Error).message);

/** 使い捨てのテスト DB の中でだけ、指定した表への追加を失敗させて実行する */
async function withFailingInsert(table: string, fn: () => Promise<void>) {
  await sql.unsafe(`
    create function public.test_write_failure() returns trigger language plpgsql as $$ begin raise exception 'write unavailable'; end $$;
    create trigger test_write_failure before insert on public.${table} for each row execute function public.test_write_failure();`);
  try {
    await fn();
  } finally {
    await sql.unsafe(`drop trigger test_write_failure on public.${table}; drop function public.test_write_failure();`);
  }
}

describe("設定と src/lib/game/furniture.ts の一致", () => {
  it("グレードの値段と、必要なプレイヤーレベルが同じ", async () => {
    const rows = await sql`select grade, price, required_player_level from public.furniture_grades`;
    expect(Object.fromEntries(rows.map((r) => [r.grade, [r.price, r.required_player_level]]))).toEqual(
      Object.fromEntries(Object.entries(FURNITURE_GRADES).map(([k, v]) => [k, [v.price, v.requiredPlayerLevel]])),
    );
  });

  it("大小ごとの買える数と枠が同じで、枠の全体は home_slot_range と隙間なく一致する", async () => {
    const rows = await sql`select size, purchase_limit, first_slot, last_slot from public.furniture_sizes order by first_slot`;
    expect(Object.fromEntries(rows.map((r) => [r.size, { purchaseLimit: r.purchase_limit, firstSlot: r.first_slot, lastSlot: r.last_slot }]))).toEqual(
      FURNITURE_SIZES,
    );
    const slots = rows.flatMap((r) => Array.from({ length: r.last_slot - r.first_slot + 1 }, (_, i) => r.first_slot + i));
    expect(slots).toEqual(Array.from({ length: HOME_FURNITURE_MAX }, (_, i) => i + 1));
    expect(await sql`select lower(public.home_slot_range()) as a, upper(public.home_slot_range()) - 1 as b`).toEqual([{ a: 1, b: HOME_FURNITURE_MAX }]);
  });

  it("売っているのは梅の 12 品目だけで、識別子・名前・種類・大小・値段が同じ", async () => {
    const rows = await sql`select item_id as id, name, kind, grade, size, price from public.furniture_catalog where on_sale order by item_id`;
    expect(rows).toHaveLength(12);
    expect([...rows]).toEqual([...FURNITURE_ITEMS].sort((a, b) => (a.id < b.id ? -1 : 1)));
  });

  it("DB の家具は、12 品目と仮の家具 4 つで全部。大小の決まっていない家具はなく、仮の家具は小さい・値段なし・売らない", async () => {
    const all = await sql`select id from public.items where kind = 'furniture'`;
    expect(all.map((r) => r.id).sort()).toEqual([...FURNITURE_ITEMS.map((f) => f.id), ...PLACEHOLDER_FURNITURE_IDS].sort());
    expect(await sql`select 1 from public.furniture_catalog`).toHaveLength(all.length);
    const placeholders = await sql`select item_id, grade, size, price, on_sale from public.furniture_catalog where kind = 'placeholder' order by item_id`;
    expect([...placeholders]).toEqual(PLACEHOLDER_FURNITURE_IDS.map((id) => ({ item_id: id, grade: null, size: "small", price: null, on_sale: false })));
    const kinds = await sql`select kind from public.furniture_kinds where kind <> 'placeholder'`;
    expect(kinds.map((r) => r.kind).sort()).toEqual(FURNITURE_KINDS.map((k) => k.kind).sort());
  });
});

describe("購入", () => {
  it("DB の値段だけ減り、1 個増え、履歴が残る。本人が履歴と所持品を読める", async () => {
    const user = await newUser(1200);
    const row = await buy(user, LARGE, "key-1");
    expect(row).toMatchObject({ user_id: user, item_id: LARGE, price: UME, idempotency_key: "key-1" });
    expect(await state(user)).toEqual({ balance: 700, items: [LARGE], spends: 1, purchases: 1 });
    const seen = await asUser(sql, user, async (tx) => ({
      purchase: await tx`select id from public.furniture_purchases`,
      item: await tx`select item_id, source from public.user_items where id = ${row.user_item_id}`,
      ledger: await tx`select amount, reason, idempotency_key from public.coin_ledger where id = ${row.ledger_id}`,
    }));
    expect(seen.purchase).toEqual([{ id: row.id }]);
    expect(seen.item).toEqual([{ item_id: LARGE, source: "purchase" }]);
    expect(seen.ledger).toEqual([{ amount: -UME, reason: "furniture", idempotency_key: "furniture:key-1" }]);
  });

  it("12 品目すべてを 1 個ずつ買える", async () => {
    const user = await newUser(12 * UME);
    for (const f of FURNITURE_ITEMS) await buy(user, f.id);
    expect(await state(user)).toEqual({ balance: 0, items: FURNITURE_ITEMS.map((f) => f.id), spends: 12, purchases: 12 });
  });

  it("残高ちょうどなら買え、1 枚足りなければ拒否して何も変わらない", async () => {
    const exact = await newUser(UME);
    await buy(exact, SMALL);
    expect((await state(exact)).balance).toBe(0);
    const short = await newUser(UME - 1);
    await expect(buy(short, SMALL)).rejects.toThrow(/^insufficient coins$/);
    expect(await state(short)).toEqual({ balance: UME - 1, items: [], spends: 0, purchases: 0 });
  });

  it.each([
    ["大きい家具は 1 個", LARGE, FURNITURE_SIZES.large.purchaseLimit],
    ["小さい家具は 5 個", SMALL, FURNITURE_SIZES.small.purchaseLimit],
  ])("買える数: %s まで。その次は拒否して何も減らず、別の品目は買える", async (_name, item, limit) => {
    const user = await newUser(10 * UME);
    for (let i = 0; i < limit; i++) await buy(user, item);
    const before = await state(user);
    expect(before.items).toHaveLength(limit);
    await expect(buy(user, item)).rejects.toThrow(/^purchase limit reached$/);
    expect(await state(user)).toEqual(before);
    await buy(user, "furniture_kago_ume");
  });

  it("仮の家具・家具以外・存在しない品目・null は、違う文言で拒否して何も変わらない", async () => {
    const user = await newUser(10 * UME);
    for (const id of PLACEHOLDER_FURNITURE_IDS) await expect(buy(user, id)).rejects.toThrow(/^furniture is not on sale$/);
    for (const id of ["pet_01", "costume_01", "pet_ryuusei", "furniture_tansu_matsu", "", null]) {
      await expect(buy(user, id)).rejects.toThrow(/^furniture not found$/);
    }
    expect(await state(user)).toEqual({ balance: 10 * UME, items: [], spends: 0, purchases: 0 });
  });

  it("不正な冪等キーは拒否して何も変わらない", async () => {
    const user = await newUser(UME);
    for (const key of [null, "", " ", "a b", "a:b", "あ", "abc\n", "x".repeat(101)]) {
      await expect(buy(user, SMALL, key)).rejects.toThrow(/^invalid idempotency key$/);
    }
    expect(await state(user)).toEqual({ balance: UME, items: [], spends: 0, purchases: 0 });
    await buy(user, SMALL, "x".repeat(100));
  });

  it("竹・松・限定は、行を足すだけで決めた値段で売れ、買える数は品目ごとに数える。売るのを止めると買えない", async () => {
    const add = async (id: string, grade: string, limitedPrice: number | null) => {
      await sql`insert into public.items (id, kind, name, rarity_tier) values (${id}, 'furniture', ${id}, 1)`;
      await sql`insert into public.furniture_items (item_id, kind, grade, limited_price, on_sale) values (${id}, 'tansu', ${grade}, ${limitedPrice}, true)`;
    };
    const ids = ["furniture_tansu_take", "furniture_tansu_matsu", "furniture_tansu_limited_a", "furniture_tansu_limited_b"];
    try {
      await add(ids[0]!, "take", null);
      await add(ids[1]!, "matsu", null);
      await add(ids[2]!, "limited", 2000);
      await add(ids[3]!, "limited", 1800);
      const user = await newUser(20_000);
      // 竹は Lv5・松は Lv15 から（Issue #309。足りないときの拒否は tests/db/player-level.test.ts）
      await sql`insert into public.player_exp_ledger (user_id, amount, reason, idempotency_key) values (${user}, 4200, 'test', 'lv15')`;
      await buy(user, LARGE);
      const prices = [];
      for (const id of ids) prices.push((await buy(user, id)).price);
      expect(prices).toEqual([1000, 1500, 2000, 1800]);
      for (const id of ids) await expect(buy(user, id)).rejects.toThrow(/^purchase limit reached$/);
      await sql`update public.furniture_items set on_sale = false where item_id = ${ids[0]!}`;
      await expect(buy(await newUser(20_000), ids[0]!)).rejects.toThrow(/^furniture is not on sale$/);
    } finally {
      await sql`delete from public.furniture_purchases where item_id = any (${ids})`;
      await sql`delete from public.user_items where item_id = any (${ids})`;
      await sql`delete from public.furniture_items where item_id = any (${ids})`;
      await sql`delete from public.items where id = any (${ids})`;
    }
  });

  it("設定の間違いを DB が拒否する: 値段の無い限定・グレードの無いものを売る、梅に個別の値段、同じ種類の梅が 2 つ、枠の重なり", async () => {
    const insert = (grade: string | null, price: number | null) =>
      sql.begin(async (tx) => {
        await tx`insert into public.items (id, kind, name, rarity_tier) values ('furniture_x', 'furniture', 'x', 1)`;
        await tx`insert into public.furniture_items (item_id, kind, grade, limited_price, on_sale) values ('furniture_x', 'tansu', ${grade}, ${price}, true)`;
      });
    await expect(insert("limited", null)).rejects.toThrow(/check constraint/);
    await expect(insert(null, null)).rejects.toThrow(/check constraint/);
    await expect(insert(null, 100)).rejects.toThrow(/check constraint/);
    await expect(insert("take", 100)).rejects.toThrow(/check constraint/);
    await expect(insert("ume", null)).rejects.toThrow(/furniture_items_kind_grade_uidx/);
    await expect(sql`update public.furniture_sizes set last_slot = 21 where size = 'small'`).rejects.toThrow(/exclusion constraint/);
  });
});

describe("再送・同時の購入", () => {
  it("同じキーの再送は最初の結果を返し、二重に減らない。残高不足・上限・販売終了の後でも同じ", async () => {
    const user = await newUser(UME);
    const first = await buy(user, LARGE, "same");
    expect(await buy(user, LARGE, "same")).toEqual(first);
    await sql`update public.furniture_items set on_sale = false where item_id = ${LARGE}`;
    try {
      expect(await buy(user, LARGE, "same")).toEqual(first);
    } finally {
      await sql`update public.furniture_items set on_sale = true where item_id = ${LARGE}`;
    }
    expect(await state(user)).toEqual({ balance: 0, items: [LARGE], spends: 1, purchases: 1 });
  });

  it("同じキーを別の品目に使うと拒否し、何も変わらない", async () => {
    const user = await newUser(5 * UME);
    await buy(user, SMALL, "same");
    const before = await state(user);
    for (const id of [LARGE, "no_such_item", null]) {
      await expect(buy(user, id, "same")).rejects.toThrow(/^idempotency key already used for another item$/);
    }
    expect(await state(user)).toEqual(before);
  });

  it("拒否されたキーは使われたことにならず、コインが足りた後に同じキーで買える", async () => {
    const user = await newUser(UME - 1);
    await expect(buy(user, SMALL, "retry")).rejects.toThrow(/insufficient coins/);
    await sql`select public.award_coins(${user}, 1, 'test', 'one-more')`;
    await buy(user, SMALL, "retry");
    expect((await state(user)).items).toEqual([SMALL]);
  });

  it("別の人が同じキーを使っても、互いに影響しない", async () => {
    const [a, b] = [await newUser(UME), await newUser(UME)];
    const first = await buy(a, SMALL, "shared");
    expect((await buy(b, LARGE, "shared")).id).not.toBe(first.id);
    expect((await state(a)).items).toEqual([SMALL]);
    expect((await state(b)).items).toEqual([LARGE]);
  });

  it("ほかの用途（入浴・ガチャ・節目）の台帳のキーと同じ文字列でも、衝突しない", async () => {
    const user = await newUser();
    await sql`select public.award_coins(${user}, 5000, 'bath_finish', 'bath_finish:2026-12-10')`;
    await sql`insert into public.gacha_pool (item_id, weight) values ('pet_01', 1)`;
    try {
      await drawGacha(sql, { userId: user, idempotencyKey: "same" });
      await buy(user, SMALL, "same");
      await drawGacha(sql, { userId: user, idempotencyKey: "furniture" });
      await buy(user, SMALL, "gacha");
    } finally {
      await sql`delete from public.gacha_pool`;
    }
    // 「:」を含むキーは受け取らないので、ほかの用途の頭（bath_finish: など）を付けたキーも作れない
    await expect(buy(user, SMALL, "pet_milestone:pet_yunosuke:5")).rejects.toThrow(/invalid idempotency key/);
    expect((await state(user)).spends).toBe(2);
  });

  it("同じキーを同時に送っても、1 回分だけ減り、全員が同じ結果を受け取る", async () => {
    const user = await newUser(5 * UME);
    const rows = await Promise.all(Array.from({ length: 4 }, () => buy(user, SMALL, "burst")));
    expect(new Set(rows.map((r) => r.id)).size).toBe(1);
    expect(await state(user)).toEqual({ balance: 4 * UME, items: [SMALL], spends: 1, purchases: 1 });
  });

  it("残高 1 回分で、別のキー・別の品目を同時に買っても、1 個だけ買えて残高は負にならない", async () => {
    const user = await newUser(UME);
    const results = await Promise.allSettled([SMALL, LARGE, "furniture_kago_ume", "furniture_noren_ume"].map((id) => buy(user, id)));
    expect(messagesOf(results)).toEqual(Array(3).fill("insufficient coins"));
    expect(await state(user)).toMatchObject({ balance: 0, spends: 1, purchases: 1 });
  });

  it.each([
    ["大きい家具", LARGE, FURNITURE_SIZES.large.purchaseLimit],
    ["小さい家具", SMALL, FURNITURE_SIZES.small.purchaseLimit],
  ])("上限の 1 つ手前で、別のキーで同時に買っても上限を超えない: %s", async (_name, item, limit) => {
    const user = await newUser(20 * UME);
    for (let i = 1; i < limit; i++) await buy(user, item);
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => buy(user, item)));
    expect(messagesOf(results)).toEqual(Array(3).fill("purchase limit reached"));
    expect(await state(user)).toEqual({ balance: (20 - limit) * UME, items: Array(limit).fill(item), spends: limit, purchases: limit });
  });

  it("購入とガチャを同時に行っても、残高は負にならない", async () => {
    const user = await newUser(UME);
    await sql`insert into public.gacha_pool (item_id, weight) values ('pet_01', 1)`;
    try {
      const results = await Promise.allSettled([buy(user, SMALL), drawGacha(sql, { userId: user, idempotencyKey: "g" })]);
      expect(messagesOf(results)).toEqual(["insufficient coins"]);
    } finally {
      await sql`delete from public.gacha_pool`;
    }
    expect((await state(user)).balance).toBeGreaterThanOrEqual(0);
  });

  it.each(["coin_ledger", "user_items", "furniture_purchases"])("途中（%s）で失敗すると全部戻り、同じキーでやり直せる", async (table) => {
    const user = await newUser(UME);
    await withFailingInsert(table, async () => {
      await expect(buy(user, SMALL, "again")).rejects.toThrow(/write unavailable/);
    });
    expect(await state(user)).toEqual({ balance: UME, items: [], spends: 0, purchases: 0 });
    await buy(user, SMALL, "again");
    expect(await state(user)).toEqual({ balance: 0, items: [SMALL], spends: 1, purchases: 1 });
  });
});

describe("権限", () => {
  it("新しい表は RLS が有効・強制で、利用者に与えた権限は読み取りだけ、anon には何もない", async () => {
    const tables = [...SETTING_TABLES, "furniture_purchases"];
    const rls = await sql`select relname from pg_class where relnamespace = 'public'::regnamespace and relname = any (${tables})
      and relrowsecurity and relforcerowsecurity`;
    expect(rls).toHaveLength(tables.length);
    for (const name of [...tables, "furniture_catalog"]) {
      const grants = await sql`select r.role, p.priv from unnest(array['anon', 'authenticated']) as r (role),
          unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) as p (priv)
        where has_table_privilege(r.role, ${"public." + name}, p.priv)`;
      expect([...grants]).toEqual([{ role: "authenticated", priv: "select" }]);
    }
  });

  it("Supabase の既定の権限（新しい表・関数を anon・利用者に全部許す）があっても、マイグレーションが外す", async () => {
    const db = await createTestDatabase({ stopBefore: MIGRATION });
    try {
      await db.sql.unsafe(`alter default privileges in schema public grant all on tables to anon, authenticated;
        alter default privileges in schema public grant execute on functions to anon, authenticated;`);
      await db.applyRest();
      for (const name of [...SETTING_TABLES, "furniture_purchases", "furniture_catalog"]) {
        const [r] = await db.sql`select has_table_privilege('anon', ${"public." + name}, 'select') as anon_read,
          has_table_privilege('authenticated', ${"public." + name}, 'insert, update, delete') as user_write`;
        expect(r).toEqual({ anon_read: false, user_write: false });
      }
      const [f] = await db.sql`select has_function_privilege('anon', 'public.purchase_furniture(text, text)', 'execute') as anon_buy,
        has_function_privilege('authenticated', 'public.check_home_furniture_slot()', 'execute') as user_trigger`;
      expect(f).toEqual({ anon_buy: false, user_trigger: false });
    } finally {
      await db.drop();
    }
  });

  it("ログインした人は一覧と設定を読めるが、値段・大小・買える数・販売中かどうかを書き換えられない", async () => {
    const user = await newUser(UME);
    expect(await asUser(sql, user, (tx) => tx`select 1 from public.furniture_catalog`)).toHaveLength(16);
    for (const name of SETTING_TABLES) expect((await asUser(sql, user, (tx) => tx`select 1 from ${tx("public." + name)}`)).length).toBeGreaterThan(0);
    const writes: ((tx: postgres.TransactionSql) => Promise<unknown>)[] = [
      (tx) => tx`update public.furniture_grades set price = 1`,
      (tx) => tx`update public.furniture_sizes set purchase_limit = 99`,
      (tx) => tx`update public.furniture_kinds set size = 'small'`,
      (tx) => tx`update public.furniture_items set on_sale = true`,
      (tx) => tx`insert into public.furniture_items (item_id, kind) values ('pet_01', 'tansu')`,
      (tx) => tx`delete from public.furniture_items`,
      (tx) => tx`update public.furniture_catalog set price = 1`,
      // 所持品・残高・履歴も直接は書けない
      (tx) => tx`insert into public.user_items (user_id, item_id, source) values (${user}, ${LARGE}, 'purchase')`,
      (tx) => tx`update public.user_items set item_id = ${LARGE}`,
      (tx) => tx`insert into public.coin_ledger (user_id, amount, reason, idempotency_key) values (${user}, 500, 'x', 'x')`,
      (tx) => tx`insert into public.furniture_purchases (user_id, idempotency_key, item_id, price, ledger_id, user_item_id) values (${user}, 'k', ${LARGE}, 1, 1, 1)`,
      (tx) => tx`update public.furniture_purchases set price = 1`,
      (tx) => tx`delete from public.furniture_purchases`,
      (tx) => tx`select public.grant_item(${user}, ${LARGE}, 'purchase')`,
    ];
    for (const write of writes) await expect(asUser(sql, user, write)).rejects.toThrow(/permission denied|cannot update view/);
  });

  it("未ログイン（anon）・利用者が分からない状態では買えず、一覧も anon には見えない", async () => {
    await expect(asRole(sql, "anon", (tx) => tx`select public.purchase_furniture(${SMALL}, 'k')`)).rejects.toThrow(/permission denied/);
    await expect(asRole(sql, "anon", (tx) => tx`select 1 from public.furniture_catalog`)).rejects.toThrow(/permission denied/);
    await expect(asRole(sql, "anon", (tx) => tx`select 1 from public.furniture_purchases`)).rejects.toThrow(/permission denied/);
    await expect(asUser(sql, null, (tx) => tx`select public.purchase_furniture(${SMALL}, 'k')`)).rejects.toThrow(/^not authenticated$/);
  });

  it("他人の履歴は読めず、購入で他人のコイン・所持品は変わらない", async () => {
    const [a, b] = [await newUser(UME), await newUser(UME)];
    await buy(a, SMALL);
    expect(await asUser(sql, b, (tx) => tx`select 1 from public.furniture_purchases`)).toHaveLength(0);
    expect(await asUser(sql, null, (tx) => tx`select 1 from public.furniture_purchases`)).toHaveLength(0);
    expect(await state(b)).toEqual({ balance: UME, items: [], spends: 0, purchases: 0 });
  });

  it("購入の関数の引数は品目と冪等キーだけで、SECURITY DEFINER・search_path 固定", async () => {
    const rows = await sql`select proname, prosecdef, proconfig, pg_get_function_identity_arguments(oid) as args from pg_proc
      where pronamespace = 'public'::regnamespace and proname in ('purchase_furniture', 'check_home_furniture_slot') order by proname`;
    expect([...rows]).toEqual([
      { proname: "check_home_furniture_slot", prosecdef: true, proconfig: ['search_path=""'], args: "" },
      { proname: "purchase_furniture", prosecdef: true, proconfig: ['search_path=""'], args: "p_item_id text, p_idempotency_key text" },
    ]);
  });

  it("アカウントを消すと、購入の履歴・所持品・台帳・配置も消える", async () => {
    const user = await newUser(UME);
    const row = await buy(user, LARGE);
    await commitAsUser(user, (tx) => tx`insert into public.home_furniture values (${user}, 21, ${row.user_item_id}, 0, 0)`);
    await sql`delete from auth.users where id = ${user}`;
    for (const table of ["furniture_purchases", "user_items", "coin_ledger", "home_furniture"]) {
      expect(await sql`select 1 from ${sql("public." + table)} where user_id = ${user}`).toHaveLength(0);
    }
  });
});

describe("部屋に置ける数（大きい 6 個・小さい 20 個）", () => {
  const grant = async (userId: string, itemId: string, db: Sql = sql) =>
    (await db`select id from public.grant_item(${userId}, ${itemId}, 'grant')`)[0]!.id as string;
  const place = (userId: string, slot: number, id: string) =>
    commitAsUser(userId, (tx) => tx`insert into public.home_furniture (user_id, slot, user_item_id, x, y) values (${userId}, ${slot}, ${id}, 0, 0)`);
  const placedCounts = async (userId: string) => {
    const rows = await sql`select c.size, count(*)::int as n from public.home_furniture h
      join public.user_items u on u.id = h.user_item_id join public.furniture_catalog c on c.item_id = u.item_id
      where h.user_id = ${userId} group by c.size`;
    return Object.fromEntries(rows.map((r) => [r.size, r.n]));
  };
  const { small, large } = FURNITURE_SIZES;

  /** 大 6・小 20 で部屋を埋め、置いていない大・小を 1 個ずつ持たせる */
  async function fullRoom() {
    const user = await newUser();
    for (let slot = small.firstSlot; slot <= small.lastSlot; slot++) await place(user, slot, await grant(user, SMALL));
    for (const [i, id] of LARGE_IDS.entries()) await place(user, large.firstSlot + i, await grant(user, id));
    return { user, spareSmall: await grant(user, SMALL), spareLarge: await grant(user, LARGE) };
  }

  it("大 6 個と小 20 個の合計 26 個を置け、どの枠にも 7 個目の大・21 個目の小は置けない", async () => {
    const { user, spareSmall, spareLarge } = await fullRoom();
    expect(await placedCounts(user)).toEqual({ small: 20, large: 6 });
    for (let slot = 0; slot <= HOME_FURNITURE_MAX + 1; slot++) {
      for (const id of [spareSmall, spareLarge]) await expect(place(user, slot, id)).rejects.toThrow(/unique constraint|check constraint/);
    }
    expect(await placedCounts(user)).toEqual({ small: 20, large: 6 });
  });

  it("空きがあっても、大きい家具は小さい枠に、小さい家具は大きい枠に置けない（文言で区別できる）", async () => {
    const user = await newUser();
    const [s, l] = [await grant(user, SMALL), await grant(user, LARGE)];
    for (const [slot, id] of [[small.firstSlot, l], [small.lastSlot, l], [large.firstSlot, s], [large.lastSlot, s]] as const) {
      await expect(place(user, slot, id)).rejects.toThrow(/^slot does not match furniture size$/);
    }
    for (const [slot, id] of [[small.lastSlot, s], [large.lastSlot, l]] as const) await place(user, slot, id);
    expect(await placedCounts(user)).toEqual({ small: 1, large: 1 });
  });

  it("枠・家具を入れ替える update でも上限を超えられない。動かす・同じ大小の入れ替え・しまってから置くのはできる", async () => {
    const { user, spareSmall, spareLarge } = await fullRoom();
    const update = (fn: (tx: postgres.TransactionSql) => Promise<unknown>) => commitAsUser(user, fn);
    await expect(update((tx) => tx`update public.home_furniture set user_item_id = ${spareLarge} where slot = 1`)).rejects.toThrow(/slot does not match/);
    await expect(update((tx) => tx`update public.home_furniture set user_item_id = ${spareSmall} where slot = 21`)).rejects.toThrow(/slot does not match/);
    await update((tx) => tx`delete from public.home_furniture where slot in (1, 21)`);
    await expect(update((tx) => tx`update public.home_furniture set slot = 21 where slot = 2`)).rejects.toThrow(/slot does not match/);
    await expect(update((tx) => tx`update public.home_furniture set slot = 1 where slot = 22`)).rejects.toThrow(/slot does not match/);
    await expect(
      update((tx) => tx`insert into public.home_furniture values (${user}, 2, ${spareLarge}, 0, 0)
        on conflict (user_id, slot) do update set user_item_id = excluded.user_item_id`),
    ).rejects.toThrow(/slot does not match/);
    await update((tx) => tx`update public.home_furniture set slot = 1 where slot = 2`);
    await update((tx) => tx`update public.home_furniture set user_item_id = ${spareSmall} where slot = 3`);
    await update((tx) => tx`update public.home_furniture set x = 7, y = 8`);
    await place(user, 21, spareLarge);
    expect(await placedCounts(user)).toEqual({ small: 19, large: 6 });
  });

  it("同時に置いても、大小それぞれの上限を超えない（分離レベルを上げても同じ）", async () => {
    for (const isolation of ["read committed", "repeatable read"]) {
      const { user, spareSmall, spareLarge } = await fullRoom();
      const extraLarge = await grant(user, LARGE);
      const extraSmall = await grant(user, SMALL);
      await sql`delete from public.home_furniture where user_id = ${user} and slot in (20, 26)`;
      const tryPlace = (slot: number, id: string) =>
        sql.begin(`isolation level ${isolation}`, async (tx) => {
          await tx.unsafe("set local role authenticated");
          await tx`select set_config('request.jwt.claim.sub', ${user}, true)`;
          expect(await tx`show transaction_isolation`).toEqual([{ transaction_isolation: isolation }]);
          await tx`insert into public.home_furniture values (${user}, ${slot}, ${id}, 0, 0)`;
          await tx`select pg_sleep(0.05)`; // 確定する前に重ねる
        });
      const results = await Promise.allSettled([
        tryPlace(26, spareLarge),
        tryPlace(26, extraLarge),
        tryPlace(20, extraLarge),
        tryPlace(20, spareSmall),
        tryPlace(20, extraSmall),
        tryPlace(26, extraSmall),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
      expect(await placedCounts(user)).toEqual({ small: 20, large: 6 });
    }
  });

  it("他人の家具は、大小の判定より先に RLS が拒否する。サーバー側の書き込みでも枠と大小は守られる", async () => {
    const [a, b] = [await newUser(), await newUser()];
    const theirs = await grant(b, LARGE);
    for (const slot of [1, 21]) {
      await expect(place(a, slot, theirs)).rejects.toThrow(/row-level security/);
      await expect(commitAsUser(a, (tx) => tx`insert into public.home_furniture values (${b}, ${slot}, ${theirs}, 0, 0)`)).rejects.toThrow(/row-level security/);
    }
    await expect(sql`insert into public.home_furniture values (${b}, 1, ${theirs}, 0, 0)`).rejects.toThrow(/slot does not match/);
  });

  it("適用前に枠 1〜20 へ置いた仮の家具は、適用後も同じまま残り、動かす・しまう・置き直すことができる", async () => {
    const db = await createTestDatabase({ stopBefore: MIGRATION });
    try {
      const user = await newUser(0, db.sql);
      // 大小を決めていない家具（後から足されたもの）が置いてあっても、適用で消さず、動かすことはできる
      await db.sql`insert into public.items (id, kind, name, rarity_tier) values ('furniture_unlisted', 'furniture', 'x', 1)`;
      for (let slot = 1; slot <= 20; slot++) {
        const id = await grant(user, slot === 20 ? "furniture_unlisted" : PLACEHOLDER_FURNITURE_IDS[slot % 4]!, db.sql);
        await db.sql`insert into public.home_furniture values (${user}, ${slot}, ${id}, ${slot}, 0)`;
      }
      const before = await db.sql`select * from public.home_furniture order by slot`;
      await db.applyRest();
      expect(await db.sql`select * from public.home_furniture order by slot`).toEqual(before);
      const asOwner = (fn: (tx: postgres.TransactionSql) => Promise<unknown>) => commitAsUser(user, fn, db.sql);
      await asOwner((tx) => tx`update public.home_furniture set y = 5`);
      const [row] = await db.sql`delete from public.home_furniture where slot = 5 returning user_item_id`;
      await asOwner((tx) => tx`insert into public.home_furniture values (${user}, 5, ${row!.user_item_id}, 0, 0)`);
      await expect(asOwner((tx) => tx`update public.home_furniture set slot = 26 where slot = 20`)).rejects.toThrow(/^furniture size is not set$/);
      expect(await db.sql`select 1 from public.home_furniture`).toHaveLength(20);
    } finally {
      await db.drop();
    }
  });
});
