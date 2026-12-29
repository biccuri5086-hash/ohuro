// 強化素材と、素材の日替わりショップ（Issue #309。決めた内容は Issue #308・D-247-3）の DB 側の検証。
// 朝 4 時の境目と曜日は、時刻を受け取る内部の関数（purchase_material_at・material_shop_at）を管理者の接続で呼んで確かめる
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { MATERIALS, MATERIAL_SHOP_ITEMS } from "@/lib/game/materials";
import { asRole, asUser, createTestDatabase, type Sql } from "./helpers";

// 2026-12-09 は水曜、12-10 は木曜、12-12 は土曜
const WED = "2026-12-09T21:00:00+09:00";
const THU = "2026-12-10T21:00:00+09:00";
const LV10 = 2700;
const LV20 = 5700;

let sql: Sql;
let drop: () => Promise<void>;

beforeAll(async () => {
  ({ sql, drop } = await createTestDatabase());
});
afterAll(async () => {
  await drop?.();
});

async function newUser(coins = 0, exp = 0): Promise<string> {
  const id = randomUUID();
  await sql`insert into auth.users (id) values (${id})`;
  if (coins > 0) await sql`select public.award_coins(${id}, ${coins}, 'test', 'fund')`;
  if (exp > 0) await sql`insert into public.player_exp_ledger (user_id, amount, reason, idempotency_key) values (${id}, ${exp}, 'test', 'fund')`;
  return id;
}

/** 本人として、いまの時刻で買う（アプリと同じ道） */
const buy = async (userId: string, material: string | null, key: string | null = randomUUID()) =>
  (await sql.begin(async (tx) => {
    await tx.unsafe("set local role authenticated");
    await tx`select set_config('request.jwt.claim.sub', ${userId}, true)`;
    return (await tx`select * from public.purchase_material(${material}, ${key})`)[0]!;
  })) as postgres.Row;
/** 時刻を決めて買う */
const buyAt = async (userId: string, material: string, at: string, key: string = randomUUID()) =>
  (await sql`select *, shop_date::text as day from public.purchase_material_at(${userId}, ${material}, ${key}, ${at})`)[0]!;
const shopAt = async (userId: string, material: string, at: string) =>
  (await sql`select on_sale_today as on, remaining_today as left, owned from public.material_shop_at(${userId}, ${at}) where material_id = ${material}`)[0]!;

/** 残高・素材・購入で増える行のすべて */
async function state(userId: string) {
  const [r] = await sql`select public.coin_balance(${userId})::int as coins,
    (select count(*)::int from public.coin_ledger where user_id = ${userId} and reason = 'material') as spends,
    (select count(*)::int from public.material_ledger where user_id = ${userId}) as gains,
    (select count(*)::int from public.material_purchases where user_id = ${userId}) as purchases`;
  const rows = await sql`select material_id, quantity from public.user_materials where user_id = ${userId}`;
  return { ...(r as { coins: number; spends: number; gains: number; purchases: number }), materials: Object.fromEntries(rows.map((m) => [m.material_id, m.quantity])) };
}
const nothing = (coins: number) => ({ coins, spends: 0, gains: 0, purchases: 0, materials: {} });
const messagesOf = (results: PromiseSettledResult<unknown>[]) =>
  results.filter((r) => r.status === "rejected").map((r) => (r.reason as Error).message);

describe("設定と src/lib/game/materials.ts の一致", () => {
  it("素材の名前と、値段・個数・上限・曜日・必要なレベルが同じ", async () => {
    expect([...(await sql`select id, name from public.materials order by sort_order`)]).toEqual([...MATERIALS]);
    const rows = await sql`select i.material_id as "materialId", quantity, price, daily_limit as "dailyLimit", weekdays,
        required_player_level as "requiredPlayerLevel"
      from public.material_shop_items i join public.materials m on m.id = i.material_id order by m.sort_order`;
    expect([...rows]).toEqual(MATERIAL_SHOP_ITEMS.map((i) => ({ ...i, weekdays: [...i.weekdays] })));
  });

  it("曜日の無い・範囲外の設定は DB が拒否する", async () => {
    for (const days of ["{}", "{0}", "{8}", "{1,null}"]) {
      await expect(sql`update public.material_shop_items set weekdays = ${days}::text::smallint[]`).rejects.toThrow(/check constraint/);
    }
  });
});

describe("購入", () => {
  it("DB の値段だけ減り、決めた個数だけ増え、履歴が残る。本人が売り場・持っている数・履歴を読める", async () => {
    const user = await newUser(1200);
    const row = await buy(user, "yunohana", "key-1");
    expect(row).toMatchObject({ user_id: user, material_id: "yunohana", quantity: 10, price: 500, idempotency_key: "key-1" });
    expect(await state(user)).toEqual({ coins: 700, spends: 1, gains: 1, purchases: 1, materials: { yunohana: 10 } });
    const seen = await asUser(sql, user, async (tx) => ({
      shop: await tx`select * from public.my_material_shop()`,
      owned: await tx`select material_id, quantity from public.user_materials`,
      ledger: await tx`select amount, reason, idempotency_key from public.material_ledger where id = ${row.material_ledger_id}`,
      coin: await tx`select amount, reason, idempotency_key from public.coin_ledger where id = ${row.coin_ledger_id}`,
      today: await tx`select shop_date = (select shop_date from public.my_material_shop() limit 1) as same from public.material_purchases`,
    }));
    expect(seen.shop.map((s) => s.material_id)).toEqual(["yunohana", "yudama", "yunokessho"]);
    expect(seen.shop[0]).toMatchObject({
      name: "湯の花", quantity: 10, price: 500, daily_limit: 2, required_player_level: 1, on_sale_today: true, remaining_today: 1, owned: 10,
    });
    expect(seen.shop[1]).toMatchObject({ on_sale_today: true, remaining_today: 1, required_player_level: 10, owned: 0 });
    expect(seen.owned).toEqual([{ material_id: "yunohana", quantity: 10 }]);
    expect(seen.ledger).toEqual([{ amount: 10, reason: "shop", idempotency_key: "shop:key-1" }]);
    expect(seen.coin).toEqual([{ amount: -500, reason: "material", idempotency_key: "material:key-1" }]);
    expect(seen.today).toEqual([{ same: true }]);
  });

  it("残高ちょうどなら買え、1 枚足りなければ拒否して何も変わらない", async () => {
    const exact = await newUser(500);
    await buy(exact, "yunohana");
    expect((await state(exact)).coins).toBe(0);
    const short = await newUser(499);
    await expect(buy(short, "yunohana")).rejects.toThrow(/^insufficient coins$/);
    expect(await state(short)).toEqual(nothing(499));
  });

  it("レベルが 1 つでも足りなければ拒否して何も変わらない。届けば買える（湯玉 Lv10・湯の結晶 Lv20）", async () => {
    for (const [material, exp, quantity, price] of [["yudama", LV10, 2, 1000], ["yunokessho", LV20, 1, 2000]] as const) {
      const short = await newUser(5000, exp - 1);
      await expect(buyAt(short, material, WED)).rejects.toThrow(/^player level too low$/);
      expect(await state(short)).toEqual(nothing(5000));
      const enough = await newUser(5000, exp);
      await buyAt(enough, material, WED);
      expect(await state(enough)).toMatchObject({ coins: 5000 - price, materials: { [material]: quantity } });
    }
  });

  it("存在しない素材・家具・null と、不正な冪等キーは拒否して何も変わらない", async () => {
    const user = await newUser(5000);
    for (const id of ["no_such", "furniture_tansu_ume", "", null]) await expect(buy(user, id)).rejects.toThrow(/^material not found$/);
    for (const key of [null, "", "a b", "a:b", "あ", "abc\n", "x".repeat(101)]) {
      await expect(buy(user, "yunohana", key)).rejects.toThrow(/^invalid idempotency key$/);
    }
    expect(await state(user)).toEqual(nothing(5000));
  });
});

describe("1 日の上限と曜日（朝 4 時の区切り）", () => {
  it.each([
    ["yunohana", 2, 0],
    ["yudama", 1, LV10],
    ["yunokessho", 1, LV20],
  ] as const)("%s は 1 日 %i 回まで。その次は拒否して何も減らない。ほかの素材の回数とは別", async (material, limit, exp) => {
    const user = await newUser(20_000, exp);
    for (let i = 0; i < limit; i++) {
      expect(await shopAt(user, material, WED)).toMatchObject({ on: true, left: limit - i });
      await buyAt(user, material, WED);
    }
    expect(await shopAt(user, material, WED)).toMatchObject({ on: true, left: 0 });
    const before = await state(user);
    await expect(buyAt(user, material, WED)).rejects.toThrow(/^daily limit reached$/);
    expect(await state(user)).toEqual(before);
    if (material !== "yunohana") await buyAt(user, "yunohana", WED);
  });

  it("3:59:59 までは前の日の分で、4:00 から次の日の分が買える", async () => {
    const user = await newUser(20_000);
    for (let i = 0; i < 2; i++) await buyAt(user, "yunohana", "2026-12-10T04:00:00+09:00");
    await expect(buyAt(user, "yunohana", "2026-12-11T03:59:59+09:00")).rejects.toThrow(/^daily limit reached$/);
    expect(await shopAt(user, "yunohana", "2026-12-11T04:00:00+09:00")).toMatchObject({ left: 2, owned: 20 });
    expect((await buyAt(user, "yunohana", "2026-12-11T04:00:00+09:00")).day).toBe("2026-12-11");
  });

  it("湯の結晶は水曜と土曜だけ。木曜の 3:59 は水曜の分、水曜の 3:59 は火曜の分", async () => {
    const user = await newUser(50_000, LV20);
    const on: number[] = [];
    for (let day = 7; day <= 13; day++) {
      const s = await shopAt(user, "yunokessho", `2026-12-${String(day).padStart(2, "0")}T12:00:00+09:00`);
      if (s.on) on.push(day);
      expect(s.left).toBe(s.on ? 1 : 0);
    }
    expect(on).toEqual([9, 12]);
    await expect(buyAt(user, "yunokessho", "2026-12-09T03:59:59+09:00")).rejects.toThrow(/^material is not on sale today$/);
    await expect(buyAt(user, "yunokessho", THU)).rejects.toThrow(/^material is not on sale today$/);
    expect(await state(user)).toEqual(nothing(50_000));
    expect((await buyAt(user, "yunokessho", "2026-12-10T03:59:59+09:00")).day).toBe("2026-12-09");
    await expect(buyAt(user, "yunokessho", "2026-12-10T04:00:00+09:00")).rejects.toThrow(/^material is not on sale today$/);
    await buyAt(user, "yunokessho", "2026-12-12T04:00:00+09:00");
    expect((await state(user)).materials).toEqual({ yunokessho: 2 });
  });
});

describe("再送・同時の購入", () => {
  it("同じキーの再送は、上限・残高不足・日が変わった後・売らない日でも最初の結果を返し、二重に減らない", async () => {
    const user = await newUser(2000, LV20);
    const first = await buyAt(user, "yunokessho", WED, "same");
    for (const at of [WED, THU]) expect(await buyAt(user, "yunokessho", at, "same")).toEqual(first);
    await expect(buyAt(user, "yunohana", WED, "same")).rejects.toThrow(/^idempotency key already used for another item$/);
    expect(await state(user)).toEqual({ coins: 0, spends: 1, gains: 1, purchases: 1, materials: { yunokessho: 1 } });
  });

  it("拒否されたキーは使われたことにならず、別の人の同じキーとも、家具の同じキーとも影響し合わない", async () => {
    const [a, b] = [await newUser(499), await newUser(1500)];
    await expect(buy(a, "yunohana", "k")).rejects.toThrow(/insufficient coins/);
    await sql`select public.award_coins(${a}, 1, 'test', 'one-more')`;
    await buy(a, "yunohana", "k");
    await buy(b, "yunohana", "k");
    await asUser(sql, b, (tx) => tx`select public.purchase_furniture('furniture_tansu_ume', 'k')`);
    expect((await state(a)).materials).toEqual({ yunohana: 10 });
    expect((await state(b)).materials).toEqual({ yunohana: 10 });
  });

  it("同じキーを同時に送っても、1 回分だけ", async () => {
    const user = await newUser(5000);
    const rows = await Promise.all(Array.from({ length: 4 }, () => buyAt(user, "yunohana", THU, "burst")));
    expect(new Set(rows.map((r) => r.id)).size).toBe(1);
    expect(await state(user)).toEqual({ coins: 4500, spends: 1, gains: 1, purchases: 1, materials: { yunohana: 10 } });
  });

  it("別のキーで同時に買っても、上限を超えず、残高も負にならない", async () => {
    const rich = await newUser(5000);
    const over = await Promise.allSettled(Array.from({ length: 4 }, () => buyAt(rich, "yunohana", THU)));
    expect(messagesOf(over)).toEqual(Array(2).fill("daily limit reached"));
    expect(await state(rich)).toMatchObject({ coins: 4000, materials: { yunohana: 20 } });
    const poor = await newUser(1000, LV10);
    const short = await Promise.allSettled(["yunohana", "yudama", "yudama", "yunohana"].map((m) => buyAt(poor, m, THU)));
    expect(messagesOf(short).length).toBeGreaterThanOrEqual(2);
    expect((await state(poor)).coins).toBe(0);
  });

  it.each(["coin_ledger", "material_ledger", "user_materials", "material_purchases"])("途中（%s）で失敗すると全部戻り、同じキーでやり直せる", async (table) => {
    const user = await newUser(500);
    await sql.unsafe(`create function public.test_write_failure() returns trigger language plpgsql as $$ begin raise exception 'write unavailable'; end $$;
      create trigger test_write_failure before insert on public.${table} for each row execute function public.test_write_failure();`);
    try {
      await expect(buy(user, "yunohana", "again")).rejects.toThrow(/write unavailable/);
    } finally {
      await sql.unsafe(`drop trigger test_write_failure on public.${table}; drop function public.test_write_failure();`);
    }
    expect(await state(user)).toEqual(nothing(500));
    await buy(user, "yunohana", "again");
    expect((await state(user)).materials).toEqual({ yunohana: 10 });
  });
});

describe("素材の台帳と残高", () => {
  const move = (userId: string, amount: number, key: string = randomUUID()) =>
    sql`insert into public.material_ledger (user_id, material_id, amount, reason, idempotency_key) values (${userId}, 'yunohana', ${amount}, 'test', ${key})`;

  it("残高は台帳の合計と同じ。負になる行は DB が拒否し、台帳にも残らない。同じキーは 1 回だけ", async () => {
    const user = await newUser();
    await expect(move(user, -1)).rejects.toThrow(/user_materials_quantity_check/);
    await move(user, 5, "win");
    await expect(move(user, 5, "win")).rejects.toThrow(/unique constraint/);
    await move(user, -3);
    await expect(move(user, -3)).rejects.toThrow(/user_materials_quantity_check/);
    expect((await state(user)).materials).toEqual({ yunohana: 2 });
    expect(await sql`select sum(amount)::int as n from public.material_ledger where user_id = ${user}`).toEqual([{ n: 2 }]);
  });

  it("鍵を取らない経路から同時に増減しても、欠けず、負にならない", async () => {
    const user = await newUser();
    await Promise.all(Array.from({ length: 4 }, () => move(user, 1)));
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => move(user, -3)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await state(user)).materials).toEqual({ yunohana: 1 });
  });
});

describe("権限", () => {
  const OWN = ["material_ledger", "user_materials", "material_purchases"];
  const TABLES = [...OWN, "materials", "material_shop_items"];

  it("すべての表で RLS が有効・強制。本人の行だけが読め、設定はログインした人だけが読める", async () => {
    const [owner, other] = [await newUser(500), await newUser()];
    await buy(owner, "yunohana");
    expect(await sql`select 1 from pg_class where relnamespace = 'public'::regnamespace and relname = any (${TABLES})
      and relrowsecurity and relforcerowsecurity`).toHaveLength(TABLES.length);
    for (const table of OWN) {
      const read = (tx: postgres.TransactionSql) => tx`select 1 from ${tx("public." + table)}`;
      expect(await asUser(sql, owner, read)).toHaveLength(1);
      expect(await asUser(sql, other, read)).toHaveLength(0);
      expect(await asUser(sql, null, read)).toHaveLength(0);
    }
    for (const table of TABLES) await expect(asRole(sql, "anon", (tx) => tx`select 1 from ${tx("public." + table)}`)).rejects.toThrow(/permission denied/);
    expect(await asUser(sql, other, (tx) => tx`select 1 from public.material_shop_items`)).toHaveLength(3);
    expect((await asUser(sql, other, (tx) => tx`select owned from public.my_material_shop()`)).map((r) => r.owned)).toEqual([0, 0, 0]);
  });

  it("利用者・anon は、素材の数・台帳・履歴・設定を直接書けず、内部の関数も呼べない", async () => {
    const user = await newUser(500);
    await buy(user, "yunohana");
    const before = await state(user);
    const attempts: ((tx: postgres.TransactionSql) => Promise<unknown>)[] = [
      (tx) => tx`insert into public.user_materials values (${user}, 'yudama', 999)`,
      (tx) => tx`update public.user_materials set quantity = 999`,
      (tx) => tx`delete from public.user_materials`,
      (tx) => tx`insert into public.material_ledger (user_id, material_id, amount, reason, idempotency_key) values (${user}, 'yudama', 9, 'x', 'x')`,
      (tx) => tx`update public.material_ledger set amount = 999`,
      (tx) => tx`delete from public.material_ledger`,
      (tx) => tx`update public.material_purchases set shop_date = '2000-01-01'`,
      (tx) => tx`delete from public.material_purchases`,
      (tx) => tx`update public.material_shop_items set price = 1`,
      (tx) => tx`update public.materials set name = 'x'`,
      (tx) => tx`select public.purchase_material_at(${user}, 'yunohana', 'k', now())`,
      (tx) => tx`select public.material_shop_at(${user}, now())`,
    ];
    for (const attempt of attempts) {
      await expect(asUser(sql, user, attempt)).rejects.toThrow(/permission denied/);
      await expect(asRole(sql, "anon", attempt)).rejects.toThrow(/permission denied/);
    }
    expect(await state(user)).toEqual(before);
    await expect(asUser(sql, null, (tx) => tx`select public.purchase_material('yunohana', 'k')`)).rejects.toThrow(/^not authenticated$/);
    await expect(asRole(sql, "anon", (tx) => tx`select public.purchase_material('yunohana', 'k')`)).rejects.toThrow(/permission denied/);
    await expect(asRole(sql, "anon", (tx) => tx`select public.my_material_shop()`)).rejects.toThrow(/permission denied/);
  });

  it("購入の関数が受け取るのは、素材と冪等キーだけ", async () => {
    expect(await sql`select pg_get_function_identity_arguments('public.purchase_material'::regproc) as args`).toEqual([
      { args: "p_material_id text, p_idempotency_key text" },
    ]);
  });

  it("アカウントを消すと、素材・台帳・購入の履歴も消える", async () => {
    const user = await newUser(500);
    await buy(user, "yunohana");
    await sql`delete from auth.users where id = ${user}`;
    for (const table of OWN) expect(await sql`select 1 from ${sql("public." + table)} where user_id = ${user}`).toHaveLength(0);
  });
});
