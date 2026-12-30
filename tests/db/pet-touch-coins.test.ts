// なでるのコイン（Issue #343・D-337-3）の DB 側の検証。
// なでて好感度が上がったときに、全部のお湯わらしを合わせて 1 日（朝 4 時区切り）3 回まで 10 コインずつ付くこと。
// 4 回目からは好感度だけ上がること。好感度の量・1 体 1 日 5 回の上限（D-329-1）と touch_pet の返り値は変わらないこと。
// 同じトランザクション・冪等（再送・同時実行で 2 回付かない）・他人の分を書けないこと・新しい関数を利用者と anon が呼べないこと。
// 数は【仮】の設定値（1 回 10・1 日 3 回）で書いている
import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { COIN_REASON_PET_TOUCH } from "@/lib/game/coins";
import { STARTER_PET_ID } from "@/lib/game/growth";
import { asRole, asUser, createTestDatabase, type Sql } from "./helpers";

const YUNO = STARTER_PET_ID;
/** なでる 1 回のコイン【仮】と、コインが付く 1 日の回数【仮】（DB の設定値と一致することを下で確かめる） */
const COIN = 10;
const LIMIT = 3;

let sql: Sql;
let drop: () => Promise<void>;
beforeAll(async () => {
  ({ sql, drop } = await createTestDatabase());
});
afterAll(async () => {
  await drop?.();
});

async function newUser(): Promise<string> {
  const id = randomUUID();
  await sql`insert into auth.users (id) values (${id})`;
  return id;
}

/** 本人として実行し、確定する（asUser は巻き戻すため、再送・同時実行の確認にはこちらを使う） */
async function commitAsUser<T>(user: string, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return (await sql.begin(async (tx) => {
    await tx.unsafe("set local role authenticated");
    await tx`select set_config('request.jwt.claim.sub', ${user}, true)`;
    return fn(tx);
  })) as T;
}
const grant = (user: string, itemId: string) => sql`select public.grant_item(${user}, ${itemId}, ${"grant"})`;
const touch = (user: string, itemId = YUNO) =>
  commitAsUser(user, async (tx) => (await tx`select * from public.touch_pet(${itemId})`)[0]!);

/** なでるのコインの台帳の行（管理者の接続） */
const touchCoins = (user: string) =>
  sql`select amount, reason, idempotency_key, bath_record_id from public.coin_ledger where user_id = ${user} and reason = ${COIN_REASON_PET_TOUCH} order by id`;
const balance = async (user: string) => Number((await sql`select public.coin_balance(${user}) as b`)[0]!.b);
const points = async (user: string) =>
  Object.fromEntries((await sql`select item_id, points from public.pet_affection where user_id = ${user}`).map((r) => [r.item_id, r.points]));
const today = async () => (await sql<{ d: string }[]>`select to_char(public.bath_day(now()), 'YYYY-MM-DD') as d`)[0]!.d;
const keys = (day: string, ns: number[]) => ns.map((n) => `pet_touch_coin:${day}:${n}`);

/** 使い捨てのテスト DB の中でだけ、指定した表への書き込みを失敗させて実行する */
async function withFailingWrites(table: string, fn: () => Promise<void>) {
  await sql.unsafe(`
    create function public.test_write_failure() returns trigger language plpgsql as $$ begin raise exception 'write unavailable'; end $$;
    create trigger test_write_failure before insert on public.${table} for each row execute function public.test_write_failure();`);
  try {
    await fn();
  } finally {
    await sql.unsafe(`drop trigger test_write_failure on public.${table}; drop function public.test_write_failure();`);
  }
}

describe("なでるのコインの設定値（Issue #343）", () => {
  it("1 回 10・1 日 3 回【仮】が、DB の 1 か所（pet_touch_coin_settings）にある", async () => {
    expect(await sql`select * from public.pet_touch_coin_settings()`).toEqual([{ amount: COIN, daily_limit: LIMIT }]);
  });

  it("台帳の理由の定数が、DB が書く理由と同じ", () => {
    expect(COIN_REASON_PET_TOUCH).toBe("pet_touch");
  });
});

describe("3 回目と 4 回目の境目", () => {
  it("1〜3 回目は 10 ずつ付き、4 回目・5 回目は好感度だけ上がる。返り値は今までどおり", async () => {
    const user = await newUser();
    const results = [];
    const balances = [];
    for (let i = 0; i < 5; i++) {
      results.push(await touch(user));
      balances.push(await balance(user));
    }
    expect(balances).toEqual([10, 20, 30, 30, 30]);
    // 返り値の形と値は D-329-1 のまま（コインのことは返さない）
    expect(results).toEqual([4, 3, 2, 1, 0].map((left) => ({ accepted: true, reason: null, stage: 1, touches_left: left })));
    expect(await points(user)).toEqual({ [YUNO]: 5 });
    const rows = await touchCoins(user);
    expect(rows.map((r) => [r.amount, r.idempotency_key, r.bath_record_id])).toEqual(
      keys(await today(), [1, 2, 3]).map((k) => [COIN, k, null]),
    );
  });

  it("その子の 1 日の上限（5 回）を超えたなでるは、好感度もコインも付かない", async () => {
    const user = await newUser();
    for (let i = 0; i < 5; i++) await touch(user);
    expect(await touch(user)).toEqual({ accepted: false, reason: "daily_limit", stage: 1, touches_left: 0 });
    expect(await points(user)).toEqual({ [YUNO]: 5 });
    expect(await touchCoins(user)).toHaveLength(LIMIT);
    expect(await balance(user)).toBe(COIN * LIMIT);
  });
});

describe("全部のお湯わらしを合わせて数える", () => {
  it("別の子をなでても、合わせて 3 回まで。どの子でも 4 回目からは好感度だけ", async () => {
    const user = await newUser();
    for (const id of ["pet_01", "pet_02"]) await grant(user, id);
    const order = [YUNO, "pet_01", "pet_02", "pet_01", YUNO, "pet_02"];
    const balances = [];
    for (const id of order) {
      expect((await touch(user, id)).accepted).toBe(true);
      balances.push(await balance(user));
    }
    expect(balances).toEqual([10, 20, 30, 30, 30, 30]);
    expect(await points(user)).toEqual({ [YUNO]: 2, pet_01: 2, pet_02: 2 });
    expect((await touchCoins(user)).map((r) => r.idempotency_key)).toEqual(keys(await today(), [1, 2, 3]));
  });

  it("1 体の好感度の上限（5 回）は今までどおり 1 体ごと。2 体で 10 回なでても、コインは 3 回分", async () => {
    const user = await newUser();
    await grant(user, "pet_01");
    for (let i = 0; i < 5; i++) await touch(user);
    for (let i = 0; i < 5; i++) expect(await touch(user, "pet_01")).toMatchObject({ accepted: true, touches_left: 4 - i });
    expect(await points(user)).toEqual({ [YUNO]: 5, pet_01: 5 });
    expect(await balance(user)).toBe(COIN * LIMIT);
  });

  it("好感度が最大の子をなでても（max_reached）、コインは付かず回数にも数えない。ほかの子で 3 回もらえる", async () => {
    const user = await newUser();
    await grant(user, "pet_01");
    await sql`insert into public.pet_affection (user_id, item_id, points) values (${user}, ${YUNO}, public.pet_affection_max_points())`;
    for (let i = 0; i < 3; i++) expect(await touch(user)).toMatchObject({ accepted: false, reason: "max_reached" });
    expect(await balance(user)).toBe(0);
    for (let i = 0; i < 4; i++) await touch(user, "pet_01");
    expect(await balance(user)).toBe(COIN * LIMIT);
  });
});

describe("日の境目（朝 4 時。public.bath_day）", () => {
  it("前の日になでた回数とコインは、今日の 3 回に数えない", async () => {
    const user = await newUser();
    await sql`
      insert into public.pet_affection_ledger (user_id, item_id, amount, reason, bath_day, idempotency_key)
      select ${user}, ${YUNO}, 1, 'pet_touch', public.bath_day(now()) - 1, 'pet_touch:yesterday:' || g from generate_series(1, 5) g`;
    await sql`
      insert into public.coin_ledger (user_id, amount, reason, idempotency_key)
      select ${user}, 10, 'pet_touch', 'pet_touch_coin:' || to_char(public.bath_day(now()) - 1, 'YYYY-MM-DD') || ':' || g
      from generate_series(1, 3) g`;
    for (let i = 0; i < 4; i++) await touch(user);
    expect(await balance(user)).toBe(COIN * LIMIT * 2);
    expect((await touchCoins(user)).slice(3).map((r) => r.idempotency_key)).toEqual(keys(await today(), [1, 2, 3]));
  });

  it("日本時間の 3:59:59 は前の日の回数、4:00 からは次の日の回数で数える（付与の関数を時刻を決めて呼ぶ）", async () => {
    const user = await newUser();
    const touchOn = (day: string, n: number) =>
      sql`insert into public.pet_affection_ledger (user_id, item_id, amount, reason, bath_day, idempotency_key)
          values (${user}, ${YUNO}, 1, 'pet_touch', ${day}::date, ${`pet_touch:${YUNO}:${day}:${n}`})`;
    const award = async (at: string) => (await sql`select (public.award_pet_touch_coin(${user}, ${at}::timestamptz)).idempotency_key as k`)[0]!.k;
    const BEFORE = "2026-12-11T03:59:59+09:00"; // bath_day = 2026-12-10
    const AFTER = "2026-12-11T04:00:00+09:00"; // bath_day = 2026-12-11
    for (const n of [1, 2, 3]) await touchOn("2026-12-10", n);
    expect(await award(BEFORE)).toBe("pet_touch_coin:2026-12-10:3");
    await touchOn("2026-12-10", 4);
    expect(await award(BEFORE)).toBeNull(); // 前の日の 4 回目
    await touchOn("2026-12-11", 1);
    expect(await award(AFTER)).toBe("pet_touch_coin:2026-12-11:1"); // 4:00 からは新しい日の 1 回目
    expect((await touchCoins(user)).map((r) => r.idempotency_key)).toEqual(["pet_touch_coin:2026-12-10:3", "pet_touch_coin:2026-12-11:1"]);
  });
});

describe("冪等・同じトランザクション", () => {
  it("同時に 10 回なでても（2 体に分けても）、コインは 3 回分だけで、同じ回目に 2 回付かない", async () => {
    const user = await newUser();
    await grant(user, "pet_01");
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => touch(user, i % 2 ? YUNO : "pet_01")));
    expect(results.filter((r) => r.accepted)).toHaveLength(10);
    expect(await points(user)).toEqual({ [YUNO]: 5, pet_01: 5 });
    expect((await touchCoins(user)).map((r) => r.idempotency_key)).toEqual(keys(await today(), [1, 2, 3]));
    expect(await balance(user)).toBe(COIN * LIMIT);
  });

  it("同じ日・同じ回目の付与をもう一度呼んでも（再送）、台帳は増えず最初の行を返す", async () => {
    const user = await newUser();
    await touch(user);
    const again = async () => (await sql`select (public.award_pet_touch_coin(${user}, now())).id::text as id`)[0]!.id;
    const [first] = await touchCoins(user);
    const id1 = await again();
    const id2 = await again();
    expect(id1).toBe(id2);
    expect(await touchCoins(user)).toEqual([first]);
    expect(await balance(user)).toBe(COIN);
  });

  it("コインが書けなければ、なでた好感度も残らず、やり直せる（同じトランザクション）", async () => {
    const user = await newUser();
    await withFailingWrites("coin_ledger", async () => {
      await expect(touch(user)).rejects.toThrow(/write unavailable/);
    });
    expect(await points(user)).toEqual({});
    expect(await sql`select 1 from public.pet_affection_ledger where user_id = ${user}`).toHaveLength(0);
    expect(await touch(user)).toMatchObject({ accepted: true, touches_left: 4 });
    expect(await points(user)).toEqual({ [YUNO]: 1 });
    expect(await balance(user)).toBe(COIN);
  });

  it("4 回目以降は、コインの台帳に書かない（書けない状態でも、好感度だけは上がる）", async () => {
    const user = await newUser();
    for (let i = 0; i < 3; i++) await touch(user);
    await withFailingWrites("coin_ledger", async () => {
      expect(await touch(user)).toMatchObject({ accepted: true, touches_left: 1 });
    });
    expect(await points(user)).toEqual({ [YUNO]: 4 });
    expect(await balance(user)).toBe(COIN * LIMIT);
  });
});

describe("他人の分・権限", () => {
  it("他人の子はなでられず、他人のコイン・回数は変わらない。回数は人ごとに数える", async () => {
    const [a, b] = [await newUser(), await newUser()];
    await grant(b, "pet_02");
    await expect(touch(a, "pet_02")).rejects.toThrow(/pet not owned/);
    for (let i = 0; i < 4; i++) await touch(a);
    expect(await balance(a)).toBe(COIN * LIMIT);
    expect(await balance(b)).toBe(0);
    await touch(b, "pet_02");
    expect(await balance(b)).toBe(COIN);
    expect((await touchCoins(b)).map((r) => r.idempotency_key)).toEqual(keys(await today(), [1]));
  });

  it("利用者・anon は、なでるのコインの設定と付与の関数を呼べない（自分にも他人にも付けられない）", async () => {
    const [user, other] = [await newUser(), await newUser()];
    for (const target of [user, other]) {
      const call = (tx: postgres.TransactionSql) => tx`select public.award_pet_touch_coin(${target}, now())`;
      await expect(asUser(sql, user, call)).rejects.toThrow(/permission denied/);
      await expect(asRole(sql, "anon", call)).rejects.toThrow(/permission denied/);
    }
    for (const call of [(tx: postgres.TransactionSql) => tx`select * from public.pet_touch_coin_settings()`]) {
      await expect(asUser(sql, user, call)).rejects.toThrow(/permission denied/);
      await expect(asRole(sql, "anon", call)).rejects.toThrow(/permission denied/);
    }
    // 利用者は台帳にも直接書けない（既存の RLS・権限のまま）
    await expect(
      asUser(sql, user, (tx) => tx`insert into public.coin_ledger (user_id, amount, reason, idempotency_key) values (${user}, 10, 'pet_touch', 'x')`),
    ).rejects.toThrow(/permission denied/);
    expect(await balance(user)).toBe(0);
    expect(await balance(other)).toBe(0);
  });

  it("関数の権限: 新しい 2 つは利用者・anon が実行できず、search_path を固定している。touch_pet は利用者だけが呼べ、引数はお湯わらしの ID だけ", async () => {
    const rows = await sql`
      select p.proname, p.prosecdef, p.proconfig, pg_get_function_identity_arguments(p.oid) as args,
        has_function_privilege('authenticated', p.oid, 'execute') as by_user, has_function_privilege('anon', p.oid, 'execute') as by_anon,
        has_function_privilege('public', p.oid, 'execute') as by_public
      from pg_proc p where p.pronamespace = 'public'::regnamespace
        and p.proname = any (${["award_pet_touch_coin", "pet_touch_coin_settings", "touch_pet"]}) order by p.proname`;
    expect(rows.map((r) => [r.proname, r.by_user, r.by_anon, r.by_public])).toEqual([
      ["award_pet_touch_coin", false, false, false],
      ["pet_touch_coin_settings", false, false, false],
      ["touch_pet", true, false, false],
    ]);
    expect(rows.every((r) => r.proconfig?.[0] === 'search_path=""')).toBe(true);
    expect(rows.find((r) => r.proname === "award_pet_touch_coin")!.prosecdef).toBe(true);
    // アプリから量・回数を受け取らない
    expect(rows.find((r) => r.proname === "touch_pet")!.args).toBe("p_item_id text, OUT accepted boolean, OUT reason text, OUT stage integer, OUT touches_left integer");
  });

  it("利用者が分からない状態ではなでるを拒否し、コインも付かない", async () => {
    await expect(asUser(sql, null, (tx) => tx`select * from public.touch_pet(${YUNO})`)).rejects.toThrow(/not authenticated/);
  });
});
