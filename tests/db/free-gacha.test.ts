// 無料ガチャ（Issue #164・#382。D-380-1・D-384-1・D-392-1）のマスタ・RLS・権限・抽選・かぶり・交換・天井の検証
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GACHA_COSTUMES, GACHA_DECORATIONS, GACHA_SETTINGS } from "@/lib/game/gacha";
import { GACHA_PETS, STARTER_PET } from "@/lib/game/pets";
import { claimGachaPity, exchangeGachaItem, getGachaStatus, pullGacha } from "@/server/game/gacha";
import { getCoinBalance } from "@/server/game/coins";
import { asRole, asUser, createTestDatabase, type Sql } from "./helpers";

const MIGRATION = "20261231090000_gacha_catalog.sql";
const BACKGROUNDS_MIGRATION = "20261231100000_gacha_backgrounds.sql";
const NEW_TABLES = ["gacha_exchanges", "gacha_pity_claims", "gacha_pull_items", "gacha_pulls"];
const COST = GACHA_SETTINGS.singleCost;
const TEN = GACHA_SETTINGS.tenCost;
const STAR3_PET = "pet_ryuusei";
const COSTUME = "costume_furopen_happi";
const DECOR1 = "decor_yuzu_andon";
const DECOR2 = "decor_kingyo_yubune";
const BACKGROUND = "decor_sakura_haikei";

let sql: Sql;
let drop: () => Promise<void>;
let master: { item_id: string; weight: number }[];
const alice = randomUUID();
const bob = randomUUID();

/** 台帳に直接コインを足す（テストの準備。管理者の接続で） */
async function fund(user: string, amount: number, key: string = randomUUID(), db: Sql = sql): Promise<void> {
  await db`insert into public.coin_ledger (user_id, amount, reason, idempotency_key) values (${user}, ${amount}, ${"test"}, ${key})`;
}

async function newUser(coins = 0): Promise<string> {
  const id = randomUUID();
  await sql`insert into auth.users (id) values (${id})`;
  if (coins > 0) await fund(id, coins);
  return id;
}

const pull = (userId: string, key: string = randomUUID(), count: 1 | 10 = 1) => pullGacha(sql, { userId, count, idempotencyKey: key });
const exchange = (userId: string, itemId: string, key: string = randomUUID()) => exchangeGachaItem(sql, { userId, itemId, idempotencyKey: key });
const claim = (userId: string, itemId: string, key: string = randomUUID()) => claimGachaPity(sql, { userId, itemId, idempotencyKey: key });
const owned = async (user: string) =>
  (await sql<{ item_id: string }[]>`select item_id from public.user_items where user_id = ${user} and item_id <> ${STARTER_PET.id} order by id`).map((r) => r.item_id);

/** 排出の表を一時的に差し替えて実行し、本来の表に戻す（使い捨てのテスト DB の中だけ） */
async function withPool(rows: [string, number][], fn: () => Promise<void>): Promise<void> {
  await sql`delete from public.gacha_pool`;
  for (const [item_id, weight] of rows) await sql`insert into public.gacha_pool (item_id, weight) values (${item_id}, ${weight})`;
  try {
    await fn();
  } finally {
    await sql`delete from public.gacha_pool`;
    await sql`insert into public.gacha_pool ${sql(master, "item_id", "weight")}`;
  }
}

/** かけらを持たせる（同じ★3 を引き続ける） */
async function userWithShards(shards: number): Promise<string> {
  const pulls = shards / GACHA_SETTINGS.shards[3] + 1; // 1 回目は本体、2 回目からかけら
  const u = await newUser(COST * pulls);
  await withPool([["pet_furopen", 1]], async () => {
    for (let i = 0; i < pulls; i++) await pull(u);
  });
  return u;
}

/** 回数ちょうどまで引いた利用者（10 連 9 回で 99 回。100 回はあと 1 回） */
async function userWithPulls(total: 99 | 100): Promise<string> {
  const u = await newUser(TEN * 9 + (total === 100 ? COST : 0));
  await withPool([["decor_awashizuku_futon", 1]], async () => {
    for (let i = 0; i < 9; i++) await pull(u, `t${i}`, 10);
    if (total === 100) await pull(u, "last");
  });
  return u;
}

beforeAll(async () => {
  ({ sql, drop } = await createTestDatabase());
  master = [...(await sql<{ item_id: string; weight: number }[]>`select item_id, weight from public.gacha_pool`)];
  await sql`insert into auth.users (id) values (${alice}), (${bob})`;
});
afterAll(async () => {
  await drop?.();
});

describe("品目のマスタと率（D-380-1・D-384-1・D-392-1）", () => {
  it("品目は、お湯わらし 12 体（★3）・衣装 5 着（★2）・装飾 54 点（背景 6 点を含む）。識別子・名前・★が画面側の一覧と同じ", async () => {
    const rows = await sql`
      select i.id, i.name, i.rarity_tier as stars, i.kind from public.gacha_pool p join public.items i on i.id = p.item_id`;
    expect(rows).toHaveLength(71);
    const of = (kind: string) =>
      rows.filter((r) => r.kind === kind).map((r) => ({ id: r.id as string, name: r.name as string, stars: r.stars as number }));
    const byId = (list: readonly { id: string }[]) => [...list].sort((a, b) => (a.id < b.id ? -1 : 1));
    expect(byId(of("pet"))).toEqual(byId(GACHA_PETS));
    expect(of("pet").every((p) => p.stars === 3)).toBe(true);
    expect(byId(of("costume"))).toEqual(byId(GACHA_COSTUMES));
    expect(byId(of("furniture"))).toEqual(byId(GACHA_DECORATIONS));
  });

  it("率の合計は 100%。お湯わらし各 0.5%・衣装各 4%・★2 の装飾は 30 点で合計 20%（背景を含む）・★1 の装飾は各 2.25%（合計 54%）", async () => {
    const rows = await sql<{ kind: string; stars: number; weights: number[]; sum: number }[]>`
      select i.kind, i.rarity_tier as stars, array_agg(distinct p.weight) as weights, sum(p.weight)::int as sum
      from public.gacha_pool p join public.items i on i.id = p.item_id group by 1, 2`;
    const total = rows.reduce((a, r) => a + r.sum, 0);
    const group = (kind: string, stars: number) => rows.find((r) => r.kind === kind && r.stars === stars)!;
    expect(rows).toHaveLength(4);
    for (const r of rows) expect(r.weights).toHaveLength(1); // 同じ★の品は同じ重み
    expect(total).toBe(1200);
    const percent = (w: number) => (w * 100) / total;
    expect(percent(group("pet", 3).weights[0]!)).toBe(0.5);
    expect(percent(group("pet", 3).sum)).toBe(6);
    expect(percent(group("costume", 2).weights[0]!)).toBe(4);
    expect(percent(group("costume", 2).sum)).toBe(20);
    expect(percent(group("furniture", 2).sum)).toBe(20);
    expect(group("furniture", 2).weights[0]).toBe(8); // 20% を 30 点で等分
    expect(master.filter((m) => m.weight === 8)).toHaveLength(30);
    expect(percent(group("furniture", 1).weights[0]!)).toBe(2.25);
    expect(percent(group("furniture", 1).sum)).toBe(54);
    const stars = (n: number) => percent(rows.filter((r) => r.stars === n).reduce((a, r) => a + r.sum, 0));
    expect([stars(1), stars(2), stars(3)]).toEqual([54, 40, 6]);
  });

  it("DB の費用・かけら・天井は、画面側の設定値と同じ", async () => {
    const [s] = await sql`select * from public.gacha_settings()`;
    expect(s).toEqual({
      single_cost: COST,
      ten_cost: TEN,
      ten_results: GACHA_SETTINGS.tenResults,
      pity_pulls: GACHA_SETTINGS.pityPulls,
      shards_star1: GACHA_SETTINGS.shards[1],
      shards_star2: GACHA_SETTINGS.shards[2],
      shards_star3: GACHA_SETTINGS.shards[3],
      exchange_decor_star1: GACHA_SETTINGS.exchange.decorStar1,
      exchange_decor_star2: GACHA_SETTINGS.exchange.decorStar2,
      exchange_costume: GACHA_SETTINGS.exchange.costume,
    });
  });

  it("以前の抽選の関数 draw_gacha は無い", async () => {
    expect(await sql`select 1 from pg_proc where proname = 'draw_gacha'`).toHaveLength(0);
  });
});

describe("1 回と 10 連の抽選", () => {
  it("新しい表と以前の表で RLS が有効で、強制もされている", async () => {
    const tables = [...NEW_TABLES, "gacha_draws", "gacha_pool"].sort();
    const rows = await sql`
      select c.relname, c.relrowsecurity, c.relforcerowsecurity from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname in ${sql(tables)} order by c.relname`;
    expect(rows).toEqual(tables.map((relname) => ({ relname, relrowsecurity: true, relforcerowsecurity: true })));
  });

  it("排出の表が空なら、コインがあっても拒否し、何も消費しない", async () => {
    const u = await newUser(COST);
    await withPool([], async () => {
      await expect(pull(u, "empty")).rejects.toThrow(/pool is empty/);
    });
    expect(await getCoinBalance(sql, u)).toBe(COST);
    expect(await sql`select 1 from public.gacha_pulls where user_id = ${u}`).toHaveLength(0);
  });

  it("1 回引くと、コインの消費・所持品の付与・記録が同時にできる", async () => {
    const u = await newUser(COST + 5);
    const [r] = await pull(u, "d1");
    expect(await getCoinBalance(sql, u)).toBe(5);
    expect(await owned(u)).toEqual([r!.itemId]);
    expect(r).toMatchObject({ position: 1, duplicate: false, shards: 0 });
    const [rec] = await sql`select weight, total_weight from public.gacha_pull_items where user_id = ${u}`;
    expect(rec).toEqual({ weight: master.find((m) => m.item_id === r!.itemId)!.weight, total_weight: 1200 });
    const ledger = await sql`select amount, reason from public.coin_ledger where user_id = ${u} and reason = ${"gacha"}`;
    expect(ledger).toEqual([{ amount: -COST, reason: "gacha" }]);
  });

  it("10 連は 10,000 コインで 11 回出し、11 回目は ★2 以上の装飾。天井の回数は 11 進む", async () => {
    const u = await newUser(TEN);
    const rows = await pull(u, "ten", 10);
    expect(rows.map((r) => r.position)).toEqual(Array.from({ length: 11 }, (_, i) => i + 1));
    expect(GACHA_DECORATIONS.filter((d) => d.stars >= 2).map((d) => String(d.id))).toContain(rows[10]!.itemId);
    expect(await getCoinBalance(sql, u)).toBe(0);
    expect(await getGachaStatus(sql, u)).toMatchObject({ totalPulls: 11, pullsUntilNextClaim: 89, pityClaimsAvailable: 0 });
  });

  it("11 回目は、★1 や衣装やお湯わらしの重みが大きくても ★2 の装飾になる", async () => {
    const u = await newUser(TEN * 10);
    await withPool(
      [
        [DECOR1, 1_000_000],
        [COSTUME, 1_000_000],
        [STAR3_PET, 1_000_000],
        [DECOR2, 1],
      ],
      async () => {
        for (let i = 0; i < 10; i++) expect((await pull(u, `g${i}`, 10))[10]).toMatchObject({ itemId: DECOR2, stars: 2 });
      },
    );
  });

  it("11 回目の ★2 以上の装飾には、背景も含まれる", async () => {
    const u = await newUser(TEN);
    await withPool(
      [
        [DECOR1, 1_000_000],
        [BACKGROUND, 1],
      ],
      async () => {
        expect((await pull(u, "bg", 10))[10]).toMatchObject({ itemId: BACKGROUND, stars: 2 });
      },
    );
  });

  it("残高が足りないときは拒否して何も変えない。ちょうどの残高なら引ける", async () => {
    const u = await newUser(TEN - 1);
    await expect(pull(u, "short", 10)).rejects.toThrow(/insufficient coins/);
    expect(await getCoinBalance(sql, u)).toBe(TEN - 1);
    expect(await owned(u)).toHaveLength(0);
    expect(await sql`select 1 from public.gacha_pulls where user_id = ${u}`).toHaveLength(0);
    await fund(u, 1);
    await pull(u, "exact", 10);
    expect(await getCoinBalance(sql, u)).toBe(0);
  });

  it("同じキーの再送は、二重に消費せず最初の結果を返す。回数の違う再送は拒否する", async () => {
    const u = await newUser(TEN);
    const a = await pull(u, "same", 10);
    const b = await pull(u, "same", 10);
    expect(b).toEqual(a);
    await expect(pull(u, "same", 1)).rejects.toThrow(/already used/);
    expect(await getCoinBalance(sql, u)).toBe(0);
    expect(await sql`select 1 from public.gacha_pull_items where user_id = ${u}`).toHaveLength(11);
    expect(await sql`select 1 from public.gacha_pulls where user_id = ${u}`).toHaveLength(1);
  });

  it("同じキーを同時に送っても、1 回分だけ引く", async () => {
    const u = await newUser(COST * 4);
    const results = await Promise.all(Array.from({ length: 4 }, () => pull(u, "burst")));
    for (const r of results) expect(r).toEqual(results[0]);
    expect(await getCoinBalance(sql, u)).toBe(COST * 3);
  });

  it("別のキーで同時に何度引いても、残高が負にならず、買えた回数だけ引ける", async () => {
    const u = await newUser(COST * 2);
    const results = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => pull(u, `c${i}`)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    const ng = results.filter((r) => r.status === "rejected");
    expect(ng).toHaveLength(6);
    for (const r of ng) expect(String((r as PromiseRejectedResult).reason)).toMatch(/insufficient coins/);
    expect(await getCoinBalance(sql, u)).toBe(0);
  });

  it("コインの付与（award_coins）と同時に引いても、残高が負にならない（同じ lock）", async () => {
    const u = await newUser(COST);
    const tasks: Promise<unknown>[] = [];
    for (let i = 0; i < 4; i++) tasks.push(pull(u, `m${i}`).catch(() => "ng"));
    for (let i = 0; i < 4; i++) tasks.push(sql`select public.award_coins(${u}, 5, ${"test"}, ${`aw${i}`})`);
    await Promise.all(tasks);
    expect(await getCoinBalance(sql, u)).toBeGreaterThanOrEqual(0);
  });

  it("10 連の最後で失敗したら、消費も付与も記録も残らず、同じキーでやり直せる", async () => {
    const u = await newUser(TEN);
    await sql.unsafe(`
      create function public.test_block_pull() returns trigger language plpgsql as $$
      begin if new.position = 11 then raise exception 'blocked for test'; end if; return new; end; $$;
      create trigger test_block before insert on public.gacha_pull_items for each row execute function public.test_block_pull();`);
    try {
      await expect(pull(u, "rb", 10)).rejects.toThrow(/blocked for test/);
    } finally {
      await sql.unsafe(`drop trigger test_block on public.gacha_pull_items; drop function public.test_block_pull();`);
    }
    expect(await getCoinBalance(sql, u)).toBe(TEN);
    expect(await owned(u)).toHaveLength(0);
    expect(await sql`select 1 from public.gacha_pulls where user_id = ${u}`).toHaveLength(0);
    expect(await pull(u, "rb", 10)).toHaveLength(11);
  });

  it("回数が 1 と 10 以外・欠けた引数・長すぎるキー・重み 0 は拒否する", async () => {
    for (const n of [0, 2, 11, -1]) await expect(sql`select public.pull_gacha(${alice}, ${n}, ${"k"})`).rejects.toThrow(/invalid pull count/);
    await expect(sql`select public.pull_gacha(null, 1, ${"k"})`).rejects.toThrow(/required/);
    await expect(sql`select public.pull_gacha(${alice}, 1, ${"x".repeat(101)})`).rejects.toThrow(/invalid idempotency key/);
    await expect(sql`insert into public.gacha_pool (item_id, weight) values (${"pet_02"}, 0)`).rejects.toThrow();
    await expect(sql`insert into public.gacha_pool (item_id, weight) values (${"no_such"}, 1)`).rejects.toThrow();
  });

  it("排出の分布: 5,000 回の結果が、★と種類ごとの率からずれていない（5 標準偏差の範囲）", async () => {
    const N = 5000;
    const u = await newUser(COST * N);
    const rows = await sql<{ kind: string; stars: number; n: number }[]>`
      select i.kind, i.rarity_tier as stars, count(*)::int as n from (
        select (d).item_id from (
          select public.pull_gacha(${u}, 1, 'dist-' || g) as d from generate_series(1, ${N}) g offset 0
        ) s
      ) t join public.items i on i.id = t.item_id group by 1, 2`;
    expect(rows.reduce((a, r) => a + r.n, 0)).toBe(N);
    for (const [kind, stars, p] of [
      ["pet", 3, 0.06],
      ["costume", 2, 0.2],
      ["furniture", 2, 0.2],
      ["furniture", 1, 0.54],
    ] as const) {
      const n = rows.find((r) => r.kind === kind && r.stars === stars)?.n ?? 0;
      const sd = Math.sqrt((p * (1 - p)) / N);
      expect(Math.abs(n / N - p), `${kind} ★${stars}: 期待 ${p}・実測 ${n}/${N}`).toBeLessThan(5 * sd);
    }
    expect(await getCoinBalance(sql, u)).toBe(0);
  }, 120_000);
});

describe("かぶりとかけら", () => {
  it.each([
    ["★1 の装飾", DECOR1, 1],
    ["★2 の装飾", DECOR2, 5],
    ["背景", BACKGROUND, 5],
    ["衣装", COSTUME, 5],
    ["★3 のお湯わらし", STAR3_PET, 10],
  ])("2 回目は所持品を増やさず、かけらになる: %s", async (_name, item, shards) => {
    const u = await newUser(COST * 2);
    await withPool([[item, 1]], async () => {
      expect((await pull(u))[0]).toMatchObject({ itemId: item, duplicate: false, shards: 0 });
      expect((await pull(u))[0]).toMatchObject({ itemId: item, duplicate: true, shards });
    });
    expect(await owned(u)).toEqual([item]);
    expect((await getGachaStatus(sql, u)).shards).toBe(shards);
  });

  it("同じ 10 連の中で同じ品が出たら、2 個目からかけらになる", async () => {
    const u = await newUser(TEN);
    await withPool([[DECOR2, 1]], async () => {
      const rows = await pull(u, "ten", 10);
      expect(rows.map((r) => r.duplicate)).toEqual([false, ...Array(10).fill(true)]);
    });
    expect(await owned(u)).toEqual([DECOR2]);
    expect((await getGachaStatus(sql, u)).shards).toBe(50);
  });
});

describe("かけらでの交換", () => {
  it.each([
    ["★1 の装飾は 10 個", DECOR1, 10],
    ["★2 の装飾は 50 個", DECOR2, 50],
    ["背景は 50 個", BACKGROUND, 50],
    ["衣装は 150 個", COSTUME, 150],
  ])("%s。同じキーの再送では二重に減らない", async (_name, item, cost) => {
    const u = await userWithShards(cost);
    expect(await exchange(u, item, "ex")).toEqual({ itemId: item, shardsSpent: cost });
    expect(await exchange(u, item, "ex")).toEqual({ itemId: item, shardsSpent: cost });
    expect((await getGachaStatus(sql, u)).shards).toBe(0);
    expect(await owned(u)).toEqual(["pet_furopen", item]);
    await expect(exchange(u, "decor_sakura_noren", "ex")).rejects.toThrow(/already used/);
  });

  it("かけらが足りない・持っている・お湯わらし・ガチャに無い品は拒否し、何も変えない", async () => {
    const u = await userWithShards(10);
    await expect(exchange(u, DECOR2)).rejects.toThrow(/insufficient shards/);
    await expect(exchange(u, STAR3_PET)).rejects.toThrow(/not exchangeable/);
    await expect(exchange(u, "furniture_andon_ume")).rejects.toThrow(/not exchangeable/);
    await expect(exchange(u, "costume_01")).rejects.toThrow(/not exchangeable/);
    expect((await getGachaStatus(sql, u)).shards).toBe(10);
    await exchange(u, DECOR1);
    await expect(exchange(u, DECOR1)).rejects.toThrow(/already owned/);
    expect(await owned(u)).toEqual(["pet_furopen", DECOR1]);
  });

  it("かけら 1 回分で同時に別の品と交換しても、1 つだけ成功する", async () => {
    const u = await userWithShards(10);
    const results = await Promise.allSettled([DECOR1, "decor_sakura_andon", "decor_yukimi_noren"].map((id) => exchange(u, id)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await getGachaStatus(sql, u)).shards).toBe(0);
  });
});

describe("天井（100 回）", () => {
  it("99 回では選べない。100 回で ★3 のお湯わらし 1 体を選べて、回数は 1 回だけ使う", async () => {
    const u = await userWithPulls(99);
    await expect(claim(u, STAR3_PET)).rejects.toThrow(/no pity claim/);
    await fund(u, COST);
    // 100 回目も抽選を固定する。本物の率だと、後で選ぶお湯わらしがたまに当たり、「持っている」で失敗する
    await withPool([["decor_awashizuku_futon", 1]], async () => void (await pull(u)));
    expect((await getGachaStatus(sql, u)).pityClaimsAvailable).toBe(1);
    expect(await claim(u, "pet_mizuhane", "p")).toEqual({ itemId: "pet_mizuhane" });
    expect(await claim(u, "pet_mizuhane", "p")).toEqual({ itemId: "pet_mizuhane" }); // 再送
    expect((await owned(u)).filter((i) => i === "pet_mizuhane")).toHaveLength(1);
    expect(await sql`select 1 from public.user_pets where user_id = ${u} and item_id = 'pet_mizuhane'`).toHaveLength(1);
    expect((await getGachaStatus(sql, u)).pityClaimsAvailable).toBe(0);
    await expect(claim(u, "pet_hinomaru")).rejects.toThrow(/no pity claim/);
  });

  it("装飾 1 点も選べる。衣装・ゆのすけ・仮の品・持っている品は選べず、回数は減らない", async () => {
    const u = await userWithPulls(100);
    await expect(claim(u, COSTUME)).rejects.toThrow(/not selectable/);
    await expect(claim(u, STARTER_PET.id)).rejects.toThrow(/not selectable/);
    await expect(claim(u, "furniture_01")).rejects.toThrow(/not selectable/);
    await expect(claim(u, "decor_awashizuku_futon")).rejects.toThrow(/already owned/);
    expect((await getGachaStatus(sql, u)).pityClaimsAvailable).toBe(1);
    expect(await claim(u, DECOR2)).toEqual({ itemId: DECOR2 });
  });

  it("背景も選べる", async () => {
    const u = await userWithPulls(100);
    expect(await claim(u, BACKGROUND)).toEqual({ itemId: BACKGROUND });
    expect(await owned(u)).toContain(BACKGROUND);
  });

  it("受け取れる回数が 1 回のとき、同時に別の品を選んでも 1 つだけ", async () => {
    const u = await userWithPulls(100);
    const results = await Promise.allSettled([claim(u, DECOR1), claim(u, DECOR2), claim(u, STAR3_PET)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });
});

describe("RLS と権限", () => {
  /** 交換と天井の記録まで持つ利用者 */
  let u: string;
  beforeAll(async () => {
    u = await userWithPulls(100);
    await exchange(u, DECOR1);
    await claim(u, STAR3_PET);
  });

  it.each(NEW_TABLES)("本人だけが自分の行を読める。anon は読めない: %s", async (table) => {
    const mine = await asUser(sql, u, (tx) => tx`select user_id from public.${tx(table)}`);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((r) => r.user_id === u)).toBe(true);
    expect(await asUser(sql, bob, (tx) => tx`select 1 from public.${tx(table)} where user_id = ${u}`)).toHaveLength(0);
    expect(await asUser(sql, null, (tx) => tx`select 1 from public.${tx(table)}`)).toHaveLength(0);
    await expect(asRole(sql, "anon", (tx) => tx`select 1 from public.${tx(table)}`)).rejects.toThrow(/permission denied/);
  });

  it.each(NEW_TABLES)("利用者は直接書き込めない: %s", async (table) => {
    await expect(asUser(sql, u, (tx) => tx`insert into public.${tx(table)} default values`)).rejects.toThrow(/permission denied/);
    await expect(asUser(sql, u, (tx) => tx`update public.${tx(table)} set user_id = ${bob}`)).rejects.toThrow(/permission denied/);
    await expect(asUser(sql, u, (tx) => tx`delete from public.${tx(table)}`)).rejects.toThrow(/permission denied/);
  });

  it("率はログインした全員が読めるが、書き換えられない。以前の履歴の表も書き込めない", async () => {
    expect(await asUser(sql, bob, (tx) => tx`select item_id, weight from public.gacha_pool`)).toHaveLength(71);
    await expect(asRole(sql, "anon", (tx) => tx`select 1 from public.gacha_pool`)).rejects.toThrow(/permission denied/);
    await expect(asRole(sql, "anon", (tx) => tx`select 1 from public.gacha_draws`)).rejects.toThrow(/permission denied/);
    await expect(asUser(sql, alice, (tx) => tx`insert into public.gacha_pool (item_id, weight) values (${"pet_02"}, 1000000)`)).rejects.toThrow(/permission denied/);
    await expect(asUser(sql, alice, (tx) => tx`update public.gacha_pool set weight = 1000000`)).rejects.toThrow(/permission denied/);
    await expect(asUser(sql, alice, (tx) => tx`delete from public.gacha_pool`)).rejects.toThrow(/permission denied/);
    await expect(asUser(sql, alice, (tx) => tx`delete from public.gacha_draws`)).rejects.toThrow(/permission denied/);
  });

  it("利用者と anon は、抽選・交換・天井・状態の関数を呼べない。service_role は呼べる", async () => {
    const calls = [
      `select public.pull_gacha('${alice}', 1, 'hack')`,
      `select public.exchange_gacha_item('${alice}', '${DECOR1}', 'hack')`,
      `select public.claim_gacha_pity('${alice}', '${DECOR1}', 'hack')`,
      `select public.gacha_status('${alice}')`,
      `select public.gacha_settings()`,
    ];
    for (const call of calls) {
      await expect(asUser(sql, alice, (tx) => tx.unsafe(call))).rejects.toThrow(/permission denied/);
      await expect(asRole(sql, "anon", (tx) => tx.unsafe(call))).rejects.toThrow(/permission denied/);
    }
    await fund(alice, COST);
    const ok = await asRole(sql, "service_role", (tx) => tx`select * from public.pull_gacha(${alice}, 1, ${"svc"})`);
    expect(ok).toHaveLength(1);
  });

  it("アカウントを消すと、ガチャの記録も一緒に消える", async () => {
    await sql`delete from auth.users where id = ${u}`;
    for (const table of NEW_TABLES) expect(await sql`select 1 from public.${sql(table)} where user_id = ${u}`).toHaveLength(0);
  });
});

describe("適用前から居る利用者の持ち物と履歴", () => {
  it("所持品・育成・コイン・以前の履歴は 1 行も変わらず、排出の表だけが 71 点に置き換わる", async () => {
    const db = await createTestDatabase({ stopBefore: MIGRATION });
    try {
      const owner = randomUUID();
      await db.sql`insert into auth.users (id) values (${owner})`;
      for (const id of ["pet_ryuusei", "costume_01", "furniture_01"]) await db.sql`select public.grant_item(${owner}, ${id}, 'grant')`;
      await db.sql`insert into public.gacha_pool (item_id, weight) values ('pet_01', 1)`;
      await fund(owner, 30, "old-fund", db.sql);
      await db.sql`select public.draw_gacha(${owner}, 30, 'before')`;
      const snapshot = async () => ({
        userItems: await db.sql`select * from public.user_items order by id`,
        userPets: await db.sql`select * from public.user_pets order by user_id, item_id`,
        ledger: await db.sql`select * from public.coin_ledger order by id`,
        draws: await db.sql`select * from public.gacha_draws order by id`,
      });
      const before = await snapshot();
      await db.applyRest();
      expect(await snapshot()).toEqual(before);
      expect(await db.sql`select 1 from public.gacha_pool`).toHaveLength(71);
      expect(await db.sql`select 1 from public.gacha_pool where item_id = 'pet_01'`).toHaveLength(0);
      // すでに持っている★3 がもう一度出たら、かけらになる。以前の抽選は天井の回数に数えない
      await db.sql`delete from public.gacha_pool where item_id <> ${STAR3_PET}`;
      await fund(owner, COST, "new-fund", db.sql);
      const [r] = await pullGacha(db.sql, { userId: owner, count: 1, idempotencyKey: "before" });
      expect(r).toMatchObject({ itemId: STAR3_PET, duplicate: true, shards: 10 });
      expect((await getGachaStatus(db.sql, owner)).totalPulls).toBe(1);
    } finally {
      await db.drop();
    }
  });

  it("背景を足しても、それまでの抽選の記録・持ち物・コインは 1 行も変わらない", async () => {
    const db = await createTestDatabase({ stopBefore: BACKGROUNDS_MIGRATION });
    try {
      const owner = randomUUID();
      await db.sql`insert into auth.users (id) values (${owner})`;
      await fund(owner, TEN, "bg-fund", db.sql);
      await pullGacha(db.sql, { userId: owner, count: 10, idempotencyKey: "bg-before" });
      const snapshot = async () => ({
        userItems: await db.sql`select * from public.user_items order by id`,
        ledger: await db.sql`select * from public.coin_ledger order by id`,
        pulls: await db.sql`select * from public.gacha_pulls order by id`,
        pullItems: await db.sql`select * from public.gacha_pull_items order by id`,
      });
      const before = await snapshot();
      await db.applyRest();
      expect(await snapshot()).toEqual(before);
    } finally {
      await db.drop();
    }
  });
});
