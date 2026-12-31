// なでるのコイン（Issue #347。DECISIONS.md D-337-3）の DB 側の検証。
// 設定の一致・1 日 3 回まで（全部の子の合計）・4 回目からは好感度だけ・同時に押しても上限を超えない・最大の子でも付く（D-347-1）／その子の上限では付かない・
// 二重付与なし・他人に付かない・好感度の量と回数は変えない・権限
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import {
  AFFECTION_MAX_POINTS,
  AFFECTION_STAGE_THRESHOLDS,
  AFFECTION_TOUCH_DAILY_LIMIT,
  AFFECTION_TOUCH_POINTS,
  TOUCH_COIN_DAILY_LIMIT,
  TOUCH_COIN_DAILY_MAX,
  TOUCH_COIN_REWARD,
  affectionLevelCap,
} from "@/lib/game/affection";
import { STARTER_PET_ID, petTotalExpFor } from "@/lib/game/growth";
import { asRole, asUser, createTestDatabase, type Sql } from "./helpers";

const YUNO = STARTER_PET_ID;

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

/** 本人として実行し、確定する（asUser は巻き戻すため、同時実行の確認にはこちらを使う） */
async function commitAsUser<T>(userId: string, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return (await sql.begin(async (tx) => {
    await tx.unsafe("set local role authenticated");
    await tx`select set_config('request.jwt.claim.sub', ${userId}, true)`;
    return fn(tx);
  })) as T;
}

const grant = (userId: string, itemId: string) => sql`select public.grant_item(${userId}, ${itemId}, ${"grant"})`;
const touch = (userId: string, itemId = YUNO) =>
  commitAsUser(userId, async (tx) => (await tx`select * from public.touch_pet(${itemId})`)[0]!);
const coinsLeft = (userId: string | null) =>
  asUser(sql, userId, async (tx) => (await tx`select public.my_touch_coins_left() as n`)[0]!.n as number);
const balance = (userId: string) => asUser(sql, userId, async (tx) => (await tx`select public.my_coin_balance()::int as b`)[0]!.b as number);
const touchCoins = (userId: string) =>
  sql`select amount, reason, idempotency_key from public.coin_ledger where user_id = ${userId} and reason = 'pet_touch' order by id`;
const points = async (userId: string) =>
  Object.fromEntries((await sql`select item_id, points from public.pet_affection where user_id = ${userId}`).map((r) => [r.item_id, r.points]));
const affectionRows = (userId: string) => sql`select id from public.pet_affection_ledger where user_id = ${userId}`;
const today = async () => (await sql`select to_char(public.bath_day(now()), 'YYYY-MM-DD') as d`)[0]!.d as string;
const level = async (userId: string, itemId = YUNO) =>
  (await sql`select level from public.user_pets where user_id = ${userId} and item_id = ${itemId}`)[0]!.level as number;
const setPoints = (userId: string, itemId: string, value: number) =>
  sql`insert into public.pet_affection (user_id, item_id, points) values (${userId}, ${itemId}, ${value})`;

describe("設定値", () => {
  it("DB の設定（pet_touch_coin_settings）と、表示用の写し（affection.ts）が一致する", async () => {
    expect(await sql`select * from public.pet_touch_coin_settings()`).toEqual([{ coins: TOUCH_COIN_REWARD, daily_limit: TOUCH_COIN_DAILY_LIMIT }]);
    expect(TOUCH_COIN_DAILY_MAX).toBe(TOUCH_COIN_REWARD * TOUCH_COIN_DAILY_LIMIT);
  });

  it("1 日のなでるのコインの最大は、入浴のコイン（1 日 1 回分）よりずっと少ない（D-337-3 の 3。10 分の 1 以下）", async () => {
    const [{ bath }] = (await sql`select public.bath_finish_coin_amount() as bath`) as unknown as [{ bath: number }];
    expect(TOUCH_COIN_DAILY_MAX * 10).toBeLessThanOrEqual(bath);
  });
});

describe("1 日 3 回まで", () => {
  it("1〜3 回目は 10 ずつ付き、4 回目からは好感度だけ上がる。戻り値で付いたコインと今日あと何回かが分かる", async () => {
    const user = await newUser();
    expect(await coinsLeft(user)).toBe(TOUCH_COIN_DAILY_LIMIT);
    const results = [];
    for (let i = 0; i < AFFECTION_TOUCH_DAILY_LIMIT; i++) results.push(await touch(user));
    expect(results.map((r) => [r.accepted, r.coins, r.coin_touches_left, r.touches_left])).toEqual([
      [true, 10, 2, 4],
      [true, 10, 1, 3],
      [true, 10, 0, 2],
      [true, 0, 0, 1],
      [true, 0, 0, 0],
    ]);
    const day = await today();
    expect(await touchCoins(user)).toEqual([1, 2, 3].map((n) => ({ amount: TOUCH_COIN_REWARD, reason: "pet_touch", idempotency_key: `pet_touch:${day}:${n}` })));
    expect(await balance(user)).toBe(TOUCH_COIN_DAILY_MAX);
    expect(await coinsLeft(user)).toBe(0);
    // 好感度の量・回数は変わらない（1 回 +1、1 体 5 回）
    expect(await points(user)).toEqual({ [YUNO]: AFFECTION_TOUCH_POINTS * AFFECTION_TOUCH_DAILY_LIMIT });
  });

  it("3 回は全部のお湯わらしの合計で数える。別の子をなでても 4 回目からは付かない", async () => {
    const user = await newUser();
    for (const id of ["pet_01", "pet_02"]) await grant(user, id);
    const order = [YUNO, "pet_01", "pet_02", "pet_01", YUNO, "pet_02"];
    const results = [];
    for (const id of order) results.push(await touch(user, id));
    expect(results.map((r) => [r.accepted, r.coins])).toEqual([
      [true, 10],
      [true, 10],
      [true, 10],
      [true, 0],
      [true, 0],
      [true, 0],
    ]);
    expect(await balance(user)).toBe(TOUCH_COIN_DAILY_MAX);
    expect(await points(user)).toEqual({ [YUNO]: 2, pet_01: 2, pet_02: 2 });
  });

  it("その子が 1 日の上限（daily_limit）でなでられないときは、コインの残りがあっても付けず、残りも減らさない", async () => {
    const user = await newUser();
    await grant(user, "pet_01");
    for (let i = 0; i < AFFECTION_TOUCH_DAILY_LIMIT; i++) await touch(user);
    // ゆのすけで 3 回分のコインを使い切ったので、別の利用者で確かめる
    const other = await newUser();
    await sql`insert into public.pet_affection_ledger (user_id, item_id, amount, reason, bath_day, idempotency_key)
      select ${other}, ${YUNO}, 1, 'pet_touch', public.bath_day(now()), 'pet_touch:' || ${YUNO} || ':' || to_char(public.bath_day(now()), 'YYYY-MM-DD') || ':' || n
      from generate_series(1, ${AFFECTION_TOUCH_DAILY_LIMIT}::int) n`;
    expect(await touch(other)).toEqual({ accepted: false, reason: "daily_limit", stage: 1, touches_left: 0, coins: 0, coin_touches_left: 3 });
    expect(await touchCoins(other)).toHaveLength(0);
    expect(await coinsLeft(other)).toBe(TOUCH_COIN_DAILY_LIMIT);
    expect(await touch(user)).toMatchObject({ accepted: false, reason: "daily_limit", coins: 0, coin_touches_left: 0 });
  });

  it("好感度が最大の子（max_reached）でも、コインは付いて残りが減る（D-347-1）。好感度・回数・好感度の記録は変わらない。ほかの子をなでると次のコインが付く", async () => {
    const user = await newUser();
    await grant(user, "pet_01");
    await setPoints(user, YUNO, AFFECTION_MAX_POINTS);
    expect(await touch(user)).toEqual({ accepted: false, reason: "max_reached", stage: 5, touches_left: 5, coins: 10, coin_touches_left: 2 });
    expect(await touchCoins(user)).toEqual([{ amount: TOUCH_COIN_REWARD, reason: "pet_touch", idempotency_key: `pet_touch:${await today()}:1` }]);
    expect(await affectionRows(user)).toHaveLength(0);
    expect(await touch(user, "pet_01")).toMatchObject({ accepted: true, coins: 10, coin_touches_left: 1 });
  });

  it("最大の子だけを 4 回なでると、3 回目まで 10 ずつ付き（合計 30）、4 回目は付かない。好感度の回数は使わない（D-347-1）", async () => {
    const user = await newUser();
    await setPoints(user, YUNO, AFFECTION_MAX_POINTS);
    const results = [];
    for (let i = 0; i < TOUCH_COIN_DAILY_LIMIT + 1; i++) results.push(await touch(user));
    expect(results.map((r) => [r.accepted, r.reason, r.coins, r.coin_touches_left, r.touches_left])).toEqual([
      [false, "max_reached", 10, 2, 5],
      [false, "max_reached", 10, 1, 5],
      [false, "max_reached", 10, 0, 5],
      [false, "max_reached", 0, 0, 5],
    ]);
    const day = await today();
    expect(await touchCoins(user)).toEqual([1, 2, 3].map((n) => ({ amount: TOUCH_COIN_REWARD, reason: "pet_touch", idempotency_key: `pet_touch:${day}:${n}` })));
    expect(await balance(user)).toBe(TOUCH_COIN_DAILY_MAX);
    expect(await points(user)).toEqual({ [YUNO]: AFFECTION_MAX_POINTS });
    expect(await affectionRows(user)).toHaveLength(0);
  });

  it("最大の子と最大でない子を混ぜても、コインは全体で 3 回まで（D-347-1）", async () => {
    const user = await newUser();
    await grant(user, "pet_01");
    await setPoints(user, YUNO, AFFECTION_MAX_POINTS);
    const order = ["pet_01", YUNO, "pet_01", YUNO, "pet_01"];
    const results = [];
    for (const id of order) results.push(await touch(user, id));
    expect(results.map((r) => [r.accepted, r.coins, r.coin_touches_left])).toEqual([
      [true, 10, 2],
      [false, 10, 1],
      [true, 10, 0],
      [false, 0, 0],
      [true, 0, 0],
    ]);
    expect(await balance(user)).toBe(TOUCH_COIN_DAILY_MAX);
    expect(await points(user)).toEqual({ [YUNO]: AFFECTION_MAX_POINTS, pet_01: 3 });
  });

  it("その子が 1 日の上限に届いていれば、最大（max_reached）でもコインは付けない", async () => {
    const user = await newUser();
    await setPoints(user, YUNO, AFFECTION_MAX_POINTS);
    // 今日 5 回なでた記録を置く（最大の子では本来書かれないが、上限に届いた後に最大になった場合と同じ状態）
    await sql`insert into public.pet_affection_ledger (user_id, item_id, amount, reason, bath_day, idempotency_key)
      select ${user}, ${YUNO}, 1, 'pet_touch', public.bath_day(now()), 'pet_touch:' || ${YUNO} || ':' || to_char(public.bath_day(now()), 'YYYY-MM-DD') || ':' || n
      from generate_series(1, ${AFFECTION_TOUCH_DAILY_LIMIT}::int) n`;
    expect(await touch(user)).toEqual({ accepted: false, reason: "max_reached", stage: 5, touches_left: 0, coins: 0, coin_touches_left: 3 });
    expect(await touchCoins(user)).toHaveLength(0);
  });

  it("持っていない子をなでても、コインは付かない（最大の子を持っていても同じ）", async () => {
    const user = await newUser();
    await setPoints(user, YUNO, AFFECTION_MAX_POINTS);
    await expect(touch(user, "pet_01")).rejects.toThrow(/pet not owned/);
    expect(await touchCoins(user)).toHaveLength(0);
    expect(await coinsLeft(user)).toBe(TOUCH_COIN_DAILY_LIMIT);
  });

  it("最大の手前で残りの分だけ好感度が付くなでるは受け付けたので、コインも付く。その後の最大の子をなでても付く（D-347-1）", async () => {
    const user = await newUser();
    await setPoints(user, YUNO, AFFECTION_MAX_POINTS - 1);
    expect(await touch(user)).toMatchObject({ accepted: true, stage: 5, coins: 10, coin_touches_left: 2 });
    expect(await touch(user)).toMatchObject({ accepted: false, reason: "max_reached", coins: 10, coin_touches_left: 1 });
    expect(await balance(user)).toBe(TOUCH_COIN_REWARD * 2);
  });

  it("なでて段階が上がると、コインが付き、その子のレベル上限も上がる（Issue #346 の pet_affection_refresh_level と両立する）", async () => {
    const user = await newUser();
    // Lv10 の節目を超え、経験値は Lv18 の分ある子を、段階 1 の上限（Lv10）で止めた状態から始める
    await sql`update public.user_pets set exp = ${petTotalExpFor(18)}, milestone_cleared = 10, level = 10
              where user_id = ${user} and item_id = ${YUNO}`;
    const [stage2] = AFFECTION_STAGE_THRESHOLDS.slice(1);
    await setPoints(user, YUNO, stage2! - AFFECTION_TOUCH_POINTS);
    expect(await level(user)).toBe(affectionLevelCap(1));
    // このなでるで段階 2 に届く。コインは 1 回目として付き、レベルは上限 Lv20 の中で経験値の分（Lv15 の節目）まで上がる
    expect(await touch(user)).toEqual({ accepted: true, reason: null, stage: 2, touches_left: AFFECTION_TOUCH_DAILY_LIMIT - 1, coins: TOUCH_COIN_REWARD, coin_touches_left: TOUCH_COIN_DAILY_LIMIT - 1 });
    expect(await touchCoins(user)).toEqual([{ amount: TOUCH_COIN_REWARD, reason: "pet_touch", idempotency_key: `pet_touch:${await today()}:1` }]);
    expect(await balance(user)).toBe(TOUCH_COIN_REWARD);
    expect(await level(user)).toBe(15);
    expect(await points(user)).toEqual({ [YUNO]: stage2 });
  });

  it("前の日の分は数えない（行を前の日のキーへ移すと、また 3 回付く）", async () => {
    const user = await newUser();
    await grant(user, "pet_01");
    for (let i = 0; i < TOUCH_COIN_DAILY_LIMIT; i++) await touch(user);
    expect(await coinsLeft(user)).toBe(0);
    await sql`update public.coin_ledger set idempotency_key = replace(idempotency_key, ${`pet_touch:${await today()}:`}, 'pet_touch:2000-01-01:')
      where user_id = ${user} and reason = 'pet_touch'`;
    expect(await coinsLeft(user)).toBe(TOUCH_COIN_DAILY_LIMIT);
    expect(await touch(user, "pet_01")).toMatchObject({ accepted: true, coins: 10, coin_touches_left: 2 });
  });
});

describe("同時実行・二重付与", () => {
  it("同時に 12 回なでても、コインは 3 回分（30）だけ。冪等キーに重なりがない", async () => {
    const user = await newUser();
    for (const id of ["pet_01", "pet_02"]) await grant(user, id);
    const ids = [YUNO, "pet_01", "pet_02"];
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => touch(user, ids[i % 3])));
    expect(results.filter((r) => r.coins > 0)).toHaveLength(TOUCH_COIN_DAILY_LIMIT);
    expect(results.every((r) => r.accepted)).toBe(true);
    const rows = await touchCoins(user);
    expect(rows).toHaveLength(TOUCH_COIN_DAILY_LIMIT);
    expect(new Set(rows.map((r) => r.idempotency_key)).size).toBe(TOUCH_COIN_DAILY_LIMIT);
    expect(await balance(user)).toBe(TOUCH_COIN_DAILY_MAX);
    // 好感度は 1 体 4 回ずつ（同時でも 1 体 5 回の上限の内）
    expect(await points(user)).toEqual({ [YUNO]: 4, pet_01: 4, pet_02: 4 });
  });

  it("最大の子を同時に 10 回なでても、コインは 3 回分（30）だけ（D-347-1）", async () => {
    const user = await newUser();
    await grant(user, "pet_01");
    await setPoints(user, YUNO, AFFECTION_MAX_POINTS);
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => touch(user, i % 2 === 0 ? YUNO : "pet_01")));
    expect(results.filter((r) => r.coins > 0)).toHaveLength(TOUCH_COIN_DAILY_LIMIT);
    const rows = await touchCoins(user);
    expect(rows).toHaveLength(TOUCH_COIN_DAILY_LIMIT);
    expect(new Set(rows.map((r) => r.idempotency_key)).size).toBe(TOUCH_COIN_DAILY_LIMIT);
    expect(await balance(user)).toBe(TOUCH_COIN_DAILY_MAX);
    expect(await points(user)).toEqual({ [YUNO]: AFFECTION_MAX_POINTS, pet_01: 5 });
  });

  it("同じ冪等キーの行がすでにあっても、二重に付けない（台帳の一意制約）", async () => {
    const user = await newUser();
    await touch(user);
    await expect(
      sql`insert into public.coin_ledger (user_id, amount, reason, idempotency_key) values (${user}, 10, 'pet_touch', ${`pet_touch:${await today()}:1`})`,
    ).rejects.toThrow(/duplicate key/);
    expect(await balance(user)).toBe(TOUCH_COIN_REWARD);
  });

  it("なでるが失敗して巻き戻ると、コインも残らない", async () => {
    const user = await newUser();
    await sql.unsafe(`
      create function public.test_write_failure() returns trigger language plpgsql as $$ begin raise exception 'write unavailable'; end $$;
      create trigger test_write_failure before insert on public.coin_ledger for each row execute function public.test_write_failure();`);
    try {
      await expect(touch(user)).rejects.toThrow(/write unavailable/);
    } finally {
      await sql.unsafe(`drop trigger test_write_failure on public.coin_ledger; drop function public.test_write_failure();`);
    }
    expect(await points(user)).toEqual({});
    expect(await touchCoins(user)).toHaveLength(0);
    expect(await touch(user)).toMatchObject({ accepted: true, coins: 10, coin_touches_left: 2 });
  });
});

describe("他人・権限", () => {
  it("コインはなでた本人にだけ付き、他人の残りの回数に数えない", async () => {
    const [a, b] = [await newUser(), await newUser()];
    for (let i = 0; i < TOUCH_COIN_DAILY_LIMIT; i++) await touch(a);
    expect(await coinsLeft(a)).toBe(0);
    expect(await coinsLeft(b)).toBe(TOUCH_COIN_DAILY_LIMIT);
    expect(await touchCoins(b)).toHaveLength(0);
    expect(await touch(b)).toMatchObject({ coins: 10, coin_touches_left: 2 });
    // 他人の台帳の行は読めない（RLS）
    expect(await asUser(sql, b, (tx) => tx`select id from public.coin_ledger where user_id = ${a}`)).toHaveLength(0);
  });

  it("利用者が分からない状態では残りは 0、なでるは拒否。anon はどれも呼べない", async () => {
    expect(await coinsLeft(null)).toBe(0);
    await expect(asUser(sql, null, (tx) => tx`select * from public.touch_pet(${YUNO})`)).rejects.toThrow(/not authenticated/);
    for (const call of [
      (tx: postgres.TransactionSql) => tx`select * from public.touch_pet(${YUNO})`,
      (tx: postgres.TransactionSql) => tx`select public.my_touch_coins_left()`,
    ]) {
      await expect(asRole(sql, "anon", call)).rejects.toThrow(/permission denied/);
    }
  });

  it("利用者が呼べるのはなでると残りを読む 2 つだけ。設定と、ほかの人の残りを数える関数は呼べない。search_path を固定している", async () => {
    const names = ["my_touch_coins_left", "pet_touch_coin_settings", "pet_touch_coins_left", "touch_pet"];
    const rows = await sql`
      select p.proname, p.prosecdef, p.proconfig,
        has_function_privilege('authenticated', p.oid, 'execute') as by_user, has_function_privilege('anon', p.oid, 'execute') as by_anon
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = any (${names}) order by p.proname`;
    expect(rows.map((r) => r.proname)).toEqual(names);
    expect(rows.filter((r) => r.by_user).map((r) => r.proname)).toEqual(["my_touch_coins_left", "touch_pet"]);
    expect(rows.filter((r) => r.by_anon)).toHaveLength(0);
    expect(rows.every((r) => r.proconfig?.[0] === 'search_path=""')).toBe(true);
    expect(rows.filter((r) => !r.prosecdef).map((r) => r.proname)).toEqual(["pet_touch_coin_settings"]);
    const user = await newUser();
    await expect(asUser(sql, user, (tx) => tx`select public.pet_touch_coins_left(${user})`)).rejects.toThrow(/permission denied/);
    await expect(asUser(sql, user, (tx) => tx`select public.award_coins(${user}, 10, 'pet_touch', 'pet_touch:x')`)).rejects.toThrow(
      /permission denied/,
    );
  });
});
