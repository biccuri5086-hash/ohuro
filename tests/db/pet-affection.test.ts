// お湯わらしの好感度（なかよし度）（Issue #334。D-329-1）の DB 側の検証。
// 設定の一致・段階・入浴での付与（1 日 1 回・選んだ 1 体）・なでる（1 体ごとに 1 日 5 回）・下がらないこと・既存の入浴の付与を壊さないこと・権限
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import {
  AFFECTION_BATH_POINTS,
  AFFECTION_MAX_POINTS,
  AFFECTION_STAGE_THRESHOLDS,
  AFFECTION_TOUCH_DAILY_LIMIT,
  AFFECTION_TOUCH_POINTS,
  affectionStage,
} from "@/lib/game/affection";
import { PET_BATH_EXP, STARTER_PET_ID } from "@/lib/game/growth";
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

/** 本人として実行し、確定する（asUser は巻き戻すため、同時実行・再送の確認にはこちらを使う） */
async function commitAsUser<T>(userId: string, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return (await sql.begin(async (tx) => {
    await tx.unsafe("set local role authenticated");
    await tx`select set_config('request.jwt.claim.sub', ${userId}, true)`;
    return fn(tx);
  })) as T;
}

const grant = (userId: string, itemId: string) => sql`select public.grant_item(${userId}, ${itemId}, ${"grant"})`;

/**
 * 開始時刻を決めて入浴の記録を作る（管理者の接続）。bathDate は、bath_day を入れる前の行（同じ日の開始が 2 件ある）を再現するときに変える。
 * 好感度の 1 日は、bath_date ではなく開始時刻の bath_day で数える
 */
async function openRecord(userId: string, startedAt: string, bathDate?: string): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into public.bath_records (user_id, bath_date, time_zone, started_at)
    values (${userId}, coalesce(${bathDate ?? null}::date, public.bath_day(${startedAt}::timestamptz)), ${"Asia/Tokyo"}, ${startedAt})
    returning id`;
  return String(row!.id);
}

const finish = (userId: string, recordId: string) =>
  commitAsUser(userId, async (tx) => (await tx`select * from public.record_bath_finish(${recordId})`)[0]!);
const touch = (userId: string, itemId = YUNO) =>
  commitAsUser(userId, async (tx) => (await tx`select * from public.touch_pet(${itemId})`)[0]!);
const setBuddy = (userId: string, itemId: string | null) =>
  commitAsUser(userId, async (tx) => (await tx`select public.set_bath_buddy(${itemId}) as buddy`)[0]!.buddy as string);
const status = (userId: string) => asUser(sql, userId, async (tx) => (await tx`select * from public.my_affection_status()`)[0]!);
const stages = (userId: string) =>
  asUser(sql, userId, async (tx) =>
    Object.fromEntries((await tx`select item_id, stage from public.my_pet_affection()`).map((r) => [r.item_id, r.stage])),
  );
/** お湯わらしごとの、今日あと何回なでて上がるか（本人の my_pet_affection） */
const touchesLeft = (userId: string) =>
  asUser(sql, userId, async (tx) =>
    Object.fromEntries((await tx`select item_id, touches_left from public.my_pet_affection()`).map((r) => [r.item_id, r.touches_left])),
  );

/** お湯わらしごとの累計（行が無い子は出さない。管理者の接続） */
const points = async (userId: string) =>
  Object.fromEntries((await sql`select item_id, points from public.pet_affection where user_id = ${userId}`).map((r) => [r.item_id, r.points]));
const ledger = (userId: string) =>
  sql`select item_id, amount, reason, idempotency_key from public.pet_affection_ledger where user_id = ${userId} order by id`;
const expOf = async (userId: string) =>
  Object.fromEntries((await sql`select item_id, exp from public.user_pets where user_id = ${userId}`).map((r) => [r.item_id, r.exp]));
const coinRows = (userId: string) => sql`select amount, reason, idempotency_key from public.coin_ledger where user_id = ${userId} order by id`;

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

describe("設定値の一致", () => {
  it("DB の設定（pet_affection_settings）と、表示用の写し（affection.ts）が一致する", async () => {
    expect(await sql`select * from public.pet_affection_settings()`).toEqual([
      {
        bath_points: AFFECTION_BATH_POINTS,
        touch_points: AFFECTION_TOUCH_POINTS,
        touch_daily_limit: AFFECTION_TOUCH_DAILY_LIMIT,
        stage_thresholds: [...AFFECTION_STAGE_THRESHOLDS],
      },
    ]);
  });

  it("段階の計算が DB（pet_affection_stage）と写し（affectionStage）で同じ。0・15・60・180・450 で上がる", async () => {
    const rows = await sql`select p, public.pet_affection_stage(p) as stage from generate_series(0, 600) p`;
    for (const r of rows) expect([r.p, r.stage]).toEqual([r.p, affectionStage(r.p)]);
    const at = (p: number) => rows.find((r) => r.p === p)!.stage;
    expect([0, 14, 15, 59, 60, 179, 180, 449, 450, 600].map(at)).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
  });
});

describe("入浴での好感度", () => {
  it("選んでいない人は、最初に受け取った子（ゆのすけ）に +10。経験値・コインは今までどおり編成の子と台帳に付く", async () => {
    const user = await newUser();
    for (const id of ["pet_01", "pet_02"]) await grant(user, id);
    expect(await status(user)).toEqual({ bath_buddy: YUNO, buddy_chosen: false });
    expect(await touchesLeft(user)).toEqual({ [YUNO]: AFFECTION_TOUCH_DAILY_LIMIT, pet_01: AFFECTION_TOUCH_DAILY_LIMIT, pet_02: AFFECTION_TOUCH_DAILY_LIMIT });
    const seen = await asUser(sql, user, async (tx) => {
      const [s] = await tx`select * from public.record_bath_start(${"Asia/Tokyo"})`;
      await tx`select public.record_bath_finish(${s!.id})`;
      return {
        affection: await tx`select item_id, points from public.pet_affection`,
        rows: await tx`select item_id, amount, reason, bath_record_id::text as rid from public.pet_affection_ledger`,
        exp: await tx`select item_id, exp from public.user_pets order by item_id`,
        coins: (await tx`select public.my_coin_balance()::int as b`)[0]!.b,
        record: String(s!.id),
      };
    });
    expect(seen.affection).toEqual([{ item_id: YUNO, points: AFFECTION_BATH_POINTS }]);
    expect(seen.rows).toEqual([{ item_id: YUNO, amount: 10, reason: "bath_finish", rid: seen.record }]);
    // 入浴の経験値は、好感度と関係なく編成（自動で入った 3 体）に 100 ずつ。好感度は経験値に入らない
    expect(seen.exp).toEqual([
      { item_id: "pet_01", exp: PET_BATH_EXP },
      { item_id: "pet_02", exp: PET_BATH_EXP },
      { item_id: YUNO, exp: PET_BATH_EXP },
    ]);
    expect(seen.coins).toBe(1000);
  });

  it("選んだ 1 体だけに付き、編成に入っていない子でもよい。編成の経験値は変わらない", async () => {
    const user = await newUser();
    for (const id of ["pet_01", "pet_02", "pet_03"]) await grant(user, id);
    expect(await setBuddy(user, "pet_03")).toBe("pet_03"); // 自動の編成（ゆのすけ・01・02）に入っていない子
    await finish(user, await openRecord(user, "2026-12-10T12:00:00Z"));
    expect(await points(user)).toEqual({ pet_03: 10 });
    expect(await expOf(user)).toEqual({ [YUNO]: 100, pet_01: 100, pet_02: 100, pet_03: 0 });
    expect(await status(user)).toMatchObject({ bath_buddy: "pet_03", buddy_chosen: true });
  });

  it("1 日 1 回だけ: 同じ日の 2 件目・再送では増えず、間に選び直しても替えた子に付かない。次の日はまた付く", async () => {
    const user = await newUser();
    await grant(user, "pet_01");
    await finish(user, await openRecord(user, "2026-12-10T12:00:00Z"));
    await expect(finish(user, await openRecord(user, "2026-12-10T10:00:00Z", "2000-01-01"))).resolves.toBeTruthy(); // 同じ日の 2 件目
    await setBuddy(user, "pet_01");
    await finish(user, await openRecord(user, "2026-12-10T14:00:00Z", "2000-01-02"));
    expect(await points(user)).toEqual({ [YUNO]: 10 });
    await finish(user, await openRecord(user, "2026-12-11T12:00:00Z"));
    expect(await points(user)).toEqual({ [YUNO]: 10, pet_01: 10 });
    expect((await ledger(user)).map((r) => r.idempotency_key)).toEqual(["bath_finish:2026-12-10", "bath_finish:2026-12-11"]);
  });

  it("同じ日の 2 件を同時に完了しても 1 回分。別の日の 2 件なら 2 回分", async () => {
    const user = await newUser();
    const same = [await openRecord(user, "2026-12-12T11:00:00Z"), await openRecord(user, "2026-12-12T12:00:00Z", "2000-01-01")];
    await Promise.all(same.map((id) => finish(user, id)));
    expect(await points(user)).toEqual({ [YUNO]: 10 });
    const other = [await openRecord(user, "2026-12-13T12:00:00Z"), await openRecord(user, "2026-12-14T12:00:00Z")];
    await Promise.all(other.map((id) => finish(user, id)));
    expect(await points(user)).toEqual({ [YUNO]: 30 });
  });

  it("好感度が書けなければ、入浴の完了・コイン・経験値も残らず、やり直せる", async () => {
    const user = await newUser();
    const record = await openRecord(user, "2026-12-15T12:00:00Z");
    await withFailingWrites("pet_affection_ledger", async () => {
      await expect(finish(user, record)).rejects.toThrow(/write unavailable/);
    });
    expect((await sql`select finished_at from public.bath_records where id = ${record}`)[0]!.finished_at).toBeNull();
    expect(await coinRows(user)).toHaveLength(0);
    expect(await expOf(user)).toEqual({ [YUNO]: 0 });
    await finish(user, record);
    expect(await points(user)).toEqual({ [YUNO]: 10 });
    expect(await expOf(user)).toEqual({ [YUNO]: 100 });
    expect((await coinRows(user)).map((r) => r.reason)).toEqual(["bath_finish"]);
  });
});

describe("なでる", () => {
  it("1 回 +1、1 体につき 1 日 5 回まで。6 回目は増やさず、理由（daily_limit）を返す", async () => {
    const user = await newUser();
    const results = [];
    for (let i = 0; i < 6; i++) results.push(await touch(user));
    expect(results.map((r) => [r.accepted, r.reason, r.touches_left])).toEqual([
      [true, null, 4],
      [true, null, 3],
      [true, null, 2],
      [true, null, 1],
      [true, null, 0],
      [false, "daily_limit", 0],
    ]);
    expect(await points(user)).toEqual({ [YUNO]: 5 });
    expect(results.every((r) => r.stage === 1)).toBe(true);
    expect(await touchesLeft(user)).toEqual({ [YUNO]: 0 });
    // 冪等キーはお湯わらしごと・日付ごと・何回目
    const day = (await sql<{ d: string }[]>`select to_char(public.bath_day(now()), 'YYYY-MM-DD') as d`)[0]!.d;
    expect((await ledger(user)).map((r) => r.idempotency_key)).toEqual([1, 2, 3, 4, 5].map((n) => `pet_touch:${YUNO}:${day}:${n}`));
  });

  it("上限はお湯わらし 1 体ごと。1 体が 5 回に届いても、別の子はその日も 5 回なでられる", async () => {
    const user = await newUser();
    await grant(user, "pet_01");
    for (let i = 0; i < 5; i++) expect(await touch(user)).toMatchObject({ accepted: true, touches_left: 4 - i });
    expect(await touch(user)).toMatchObject({ accepted: false, reason: "daily_limit", touches_left: 0 });
    expect(await touchesLeft(user)).toEqual({ [YUNO]: 0, pet_01: 5 });
    for (let i = 0; i < 5; i++) expect(await touch(user, "pet_01")).toMatchObject({ accepted: true, touches_left: 4 - i });
    expect(await touch(user, "pet_01")).toMatchObject({ accepted: false, reason: "daily_limit", touches_left: 0 });
    expect(await touch(user)).toMatchObject({ accepted: false, reason: "daily_limit" });
    expect(await points(user)).toEqual({ [YUNO]: 5, pet_01: 5 });
    expect(await touchesLeft(user)).toEqual({ [YUNO]: 0, pet_01: 0 });
  });

  it("交互になでても、それぞれの子の回数を別に数える", async () => {
    const user = await newUser();
    await grant(user, "pet_01");
    for (const id of [YUNO, YUNO, "pet_01", "pet_01", YUNO]) expect((await touch(user, id)).accepted).toBe(true);
    expect(await touch(user, "pet_01")).toMatchObject({ accepted: true, touches_left: 2 });
    expect(await touchesLeft(user)).toEqual({ [YUNO]: 2, pet_01: 2 });
    expect(await points(user)).toEqual({ [YUNO]: 3, pet_01: 3 });
  });

  it("同時に 8 回なでても、その子は 5 回分だけ。2 体を同時になでても、それぞれ 5 回分だけ", async () => {
    const user = await newUser();
    const results = await Promise.all(Array.from({ length: 8 }, () => touch(user)));
    expect(results.filter((r) => r.accepted)).toHaveLength(5);
    expect(await points(user)).toEqual({ [YUNO]: 5 });

    const other = await newUser();
    await grant(other, "pet_01");
    const both = await Promise.all(Array.from({ length: 16 }, (_, i) => touch(other, i % 2 ? YUNO : "pet_01")));
    expect(both.filter((r) => r.accepted)).toHaveLength(10);
    expect(await points(other)).toEqual({ [YUNO]: 5, pet_01: 5 });
  });

  it("前の日になでた回数は、今日の上限に数えない（日付が変わると戻る）", async () => {
    const user = await newUser();
    await sql`
      insert into public.pet_affection_ledger (user_id, item_id, amount, reason, bath_day, idempotency_key)
      select ${user}, ${YUNO}, 1, 'pet_touch', public.bath_day(now()) - 1, 'pet_touch:yesterday:' || g from generate_series(1, 5) g`;
    expect(await touchesLeft(user)).toEqual({ [YUNO]: 5 });
    expect(await touch(user)).toMatchObject({ accepted: true, touches_left: 4 });
  });

  it("今日 5 回なでた子も、その日の行を前の日へ移すと（日付が変わったのと同じ）また 5 回なでられる", async () => {
    const user = await newUser();
    for (let i = 0; i < 5; i++) await touch(user);
    expect(await touch(user)).toMatchObject({ accepted: false, reason: "daily_limit" });
    await sql`update public.pet_affection_ledger set bath_day = bath_day - 1, idempotency_key = 'moved:' || idempotency_key where user_id = ${user}`;
    expect(await touchesLeft(user)).toEqual({ [YUNO]: 5 });
    for (let i = 0; i < 5; i++) expect(await touch(user)).toMatchObject({ accepted: true, touches_left: 4 - i });
    expect(await touch(user)).toMatchObject({ accepted: false, reason: "daily_limit" });
    expect(await points(user)).toEqual({ [YUNO]: 10 });
  });

  it("入浴と合わせて段階が上がり、なでた後の段階を返す。入浴 1 回となで 5 回で 15（2 段目）", async () => {
    const user = await newUser();
    await finish(user, await openRecord(user, "2026-12-16T12:00:00Z"));
    for (let i = 0; i < 4; i++) await touch(user);
    expect(await touch(user)).toMatchObject({ accepted: true, stage: 2, touches_left: 0 });
    expect(await stages(user)).toEqual({ [YUNO]: 2 });
  });

  it("持っていない子・空はなでられず、何も変わらない。なでても経験値は変わらない（コインは Issue #347 で 1 日 3 回まで付く。tests/db/touch-coins.test.ts）", async () => {
    const user = await newUser();
    await expect(touch(user, "pet_04")).rejects.toThrow(/pet not owned/);
    await expect(commitAsUser(user, (tx) => tx`select * from public.touch_pet(${null})`)).rejects.toThrow(/pet not owned/);
    expect(await coinRows(user)).toHaveLength(0);
    await touch(user);
    expect(await points(user)).toEqual({ [YUNO]: 1 });
    expect(await expOf(user)).toEqual({ [YUNO]: 0 });
    expect((await coinRows(user)).map((r) => r.reason)).toEqual(["pet_touch"]);
  });
});

describe("いっしょにお風呂に入る子", () => {
  it("持っている子だけを選べる。持っていない子・空・他人だけの子は拒否し、前の選択が残る", async () => {
    const [user, other] = [await newUser(), await newUser()];
    await grant(other, "pet_02");
    await grant(user, "pet_01");
    await setBuddy(user, "pet_01");
    for (const bad of ["pet_02", "pet_04", null]) await expect(setBuddy(user, bad)).rejects.toThrow(/pet not owned/);
    expect(await status(user)).toMatchObject({ bath_buddy: "pet_01", buddy_chosen: true });
    expect(await status(other)).toMatchObject({ bath_buddy: YUNO, buddy_chosen: false });
  });

  it("段階は持っている子ごとに返し、まだ上がっていない子は 1", async () => {
    const user = await newUser();
    await grant(user, "pet_01");
    await sql`insert into public.pet_affection (user_id, item_id, points) values (${user}, ${"pet_01"}, 200)`;
    expect(await stages(user)).toEqual({ [YUNO]: 1, pet_01: 4 });
  });
});

describe("下がらない", () => {
  it("入浴・なでる・選び直しを重ねても、どの子の値も減らない", async () => {
    const user = await newUser();
    await grant(user, "pet_01");
    const history: Record<string, number>[] = [];
    const snap = async () => history.push(await points(user));
    await finish(user, await openRecord(user, "2026-12-17T12:00:00Z"));
    await snap();
    await setBuddy(user, "pet_01");
    await snap();
    for (let i = 0; i < 6; i++) {
      await touch(user, i % 2 ? YUNO : "pet_01");
      await snap();
    }
    await finish(user, await openRecord(user, "2026-12-18T12:00:00Z"));
    await snap();
    for (let i = 1; i < history.length; i++) {
      for (const [id, value] of Object.entries(history[i - 1]!)) expect(history[i]![id]).toBeGreaterThanOrEqual(value);
    }
    // なでるの上限は 1 体ごとなので、交互の 6 回はすべて付く（それぞれ 3 回）
    expect(history.at(-1)).toEqual({ [YUNO]: 13, pet_01: 13 });
  });

  it("管理者の直接の更新でも、減らす変更は DB が拒否する。負の量の付与もできない", async () => {
    const user = await newUser();
    await touch(user);
    await expect(sql`update public.pet_affection set points = 0 where user_id = ${user}`).rejects.toThrow(/never decreases/);
    await expect(sql`select public.add_pet_affection(${user}, ${YUNO}, -1)`).rejects.toThrow(/must be positive/);
    await expect(
      sql`insert into public.pet_affection_ledger (user_id, item_id, amount, reason, bath_day, idempotency_key)
          values (${user}, ${YUNO}, -1, 'pet_touch', current_date, 'x')`,
    ).rejects.toThrow(/check/);
    expect(await points(user)).toEqual({ [YUNO]: 1 });
  });
});

describe("最大（450【仮】）で止める", () => {
  /** 累計を決めた値にする（管理者の接続。テストの準備だけ） */
  const setPoints = (userId: string, itemId: string, value: number) =>
    sql`insert into public.pet_affection (user_id, item_id, points) values (${userId}, ${itemId}, ${value})`;

  it("上限は設定の配列の最後で、写しと一致する", async () => {
    expect(await sql`select public.pet_affection_max_points() as m`).toEqual([{ m: AFFECTION_MAX_POINTS }]);
  });

  it("最大の手前で入浴すると、残りの分だけ付いて 450 で止まる。次の日の入浴では何も書かない", async () => {
    const user = await newUser();
    await setPoints(user, YUNO, AFFECTION_MAX_POINTS - 3);
    await finish(user, await openRecord(user, "2026-12-21T12:00:00Z"));
    expect(await points(user)).toEqual({ [YUNO]: AFFECTION_MAX_POINTS });
    expect((await ledger(user)).map((r) => [r.reason, r.amount])).toEqual([["bath_finish", 3]]);
    await finish(user, await openRecord(user, "2026-12-22T12:00:00Z"));
    expect(await points(user)).toEqual({ [YUNO]: AFFECTION_MAX_POINTS });
    expect(await ledger(user)).toHaveLength(1);
  });

  it("最大の子で入浴しても、完了・経験値・コインは今までどおり成功する", async () => {
    const user = await newUser();
    await setPoints(user, YUNO, AFFECTION_MAX_POINTS);
    const record = await openRecord(user, "2026-12-23T12:00:00Z");
    expect((await finish(user, record)).finished_at).not.toBeNull();
    expect(await expOf(user)).toEqual({ [YUNO]: PET_BATH_EXP });
    expect((await coinRows(user)).map((r) => r.reason)).toEqual(["bath_finish"]);
    expect(await points(user)).toEqual({ [YUNO]: AFFECTION_MAX_POINTS });
    expect(await ledger(user)).toHaveLength(0);
  });

  it("最大の子をなでると、増やさず回数も使わずに max_reached を返す。ほかの子はなでられる", async () => {
    const user = await newUser();
    await grant(user, "pet_01");
    await setPoints(user, YUNO, AFFECTION_MAX_POINTS - 1);
    expect(await touch(user)).toMatchObject({ accepted: true, stage: 5, touches_left: 4 });
    // 最大の子でもコインは付く（D-347-1。tests/db/touch-coins.test.ts）。好感度・回数は変わらない
    expect(await touch(user)).toEqual({ accepted: false, reason: "max_reached", stage: 5, touches_left: 4, coins: 10, coin_touches_left: 1 });
    expect(await touchesLeft(user)).toEqual({ [YUNO]: 4, pet_01: 5 });
    expect(await touch(user, "pet_01")).toMatchObject({ accepted: true, touches_left: 4 });
    expect(await points(user)).toEqual({ [YUNO]: AFFECTION_MAX_POINTS, pet_01: 1 });
  });

  it("ほかの子が 1 日の上限に届いていても、最大の子には max_reached を返す（最大の子の回数は使わない）", async () => {
    const user = await newUser();
    await grant(user, "pet_01");
    await setPoints(user, YUNO, AFFECTION_MAX_POINTS);
    for (let i = 0; i < 5; i++) await touch(user, "pet_01");
    expect(await touch(user)).toMatchObject({ accepted: false, reason: "max_reached", touches_left: 5 });
    expect(await touch(user, "pet_01")).toMatchObject({ accepted: false, reason: "daily_limit", touches_left: 0 });
  });

  it("その子が 1 日の上限に届いていて、しかも最大なら max_reached を返す", async () => {
    const user = await newUser();
    await setPoints(user, YUNO, AFFECTION_MAX_POINTS - 5);
    for (let i = 0; i < 5; i++) expect(await touch(user)).toMatchObject({ accepted: true });
    expect(await touch(user)).toEqual({ accepted: false, reason: "max_reached", stage: 5, touches_left: 0, coins: 0, coin_touches_left: 0 });
    expect(await points(user)).toEqual({ [YUNO]: AFFECTION_MAX_POINTS });
  });

  it("最大を超える値は、管理者の直接の書き込みでも DB が拒否する（減らさないトリガーとも矛盾しない）", async () => {
    const user = await newUser();
    await expect(setPoints(user, YUNO, AFFECTION_MAX_POINTS + 1)).rejects.toThrow(/exceeds the max/);
    await setPoints(user, YUNO, AFFECTION_MAX_POINTS);
    await expect(sql`update public.pet_affection set points = points + 1 where user_id = ${user}`).rejects.toThrow(/exceeds the max/);
    await expect(sql`update public.pet_affection set points = 0 where user_id = ${user}`).rejects.toThrow(/never decreases/);
    expect(await points(user)).toEqual({ [YUNO]: AFFECTION_MAX_POINTS });
  });
});

describe("権限（RLS・関数）", () => {
  const TABLES = ["pet_affection", "pet_affection_ledger", "user_bath_buddy"];

  it("新しい表はすべて RLS が有効で、強制もされている", async () => {
    const rows = await sql`
      select relname, relrowsecurity, relforcerowsecurity from pg_class
      where relnamespace = 'public'::regnamespace and relname = any (${TABLES}) order by relname`;
    expect(rows).toEqual(TABLES.map((relname) => ({ relname, relrowsecurity: true, relforcerowsecurity: true })));
  });

  it("本人だけが読める。他人・利用者が分からない状態では 0 行、anon は拒否", async () => {
    const [owner, other] = [await newUser(), await newUser()];
    await setBuddy(owner, YUNO);
    await touch(owner);
    for (const table of TABLES) {
      const read = (tx: postgres.TransactionSql) => tx`select user_id from ${tx("public." + table)} where user_id = ${owner}`;
      expect(await asUser(sql, owner, read)).toHaveLength(1);
      expect(await asUser(sql, other, read)).toHaveLength(0);
      expect(await asUser(sql, null, read)).toHaveLength(0);
      await expect(asRole(sql, "anon", read)).rejects.toThrow(/permission denied/);
    }
  });

  it("利用者・anon は、好感度・履歴・選んだ子を直接書き込めない", async () => {
    const user = await newUser();
    await touch(user);
    const attempts: ((tx: postgres.TransactionSql) => Promise<unknown>)[] = [
      (tx) => tx`update public.pet_affection set points = 9999`,
      (tx) => tx`insert into public.pet_affection (user_id, item_id, points) values (${user}, ${YUNO}, 9999)`,
      (tx) => tx`delete from public.pet_affection`,
      (tx) =>
        tx`insert into public.pet_affection_ledger (user_id, item_id, amount, reason, bath_day, idempotency_key)
           values (${user}, ${YUNO}, 1, 'pet_touch', current_date, 'x')`,
      (tx) => tx`update public.pet_affection_ledger set amount = 100`,
      (tx) => tx`delete from public.pet_affection_ledger`,
      (tx) => tx`insert into public.user_bath_buddy (user_id, item_id) values (${user}, ${YUNO})`,
      (tx) => tx`update public.user_bath_buddy set item_id = ${YUNO}`,
      (tx) => tx`delete from public.user_bath_buddy`,
    ];
    for (const attempt of attempts) {
      await expect(asUser(sql, user, attempt)).rejects.toThrow(/permission denied/);
      await expect(asRole(sql, "anon", attempt)).rejects.toThrow(/permission denied/);
    }
    expect(await points(user)).toEqual({ [YUNO]: 1 });
  });

  it("利用者が呼べるのは 4 つ（状態・段階を読む、選ぶ、なでる）だけ。anon はどれも呼べない。すべて search_path を固定している", async () => {
    const names = [
      "add_pet_affection",
      "award_bath_affection",
      "bath_buddy",
      "my_affection_status",
      "my_pet_affection",
      "pet_affection_max_points",
      "pet_affection_never_decreases",
      "pet_affection_points",
      "pet_affection_settings",
      "pet_affection_stage",
      "pet_affection_within_max",
      "pet_touches_left",
      "set_bath_buddy",
      "touch_pet",
    ];
    const rows = await sql`
      select p.proname, p.prosecdef, p.proconfig,
        has_function_privilege('authenticated', p.oid, 'execute') as by_user, has_function_privilege('anon', p.oid, 'execute') as by_anon
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = any (${names}) order by p.proname`;
    expect(rows.map((r) => r.proname)).toEqual(names);
    expect(rows.filter((r) => r.by_user).map((r) => r.proname)).toEqual(["my_affection_status", "my_pet_affection", "set_bath_buddy", "touch_pet"]);
    expect(rows.filter((r) => r.by_anon)).toHaveLength(0);
    expect(rows.every((r) => r.proconfig?.[0] === 'search_path=""')).toBe(true);
    // SECURITY DEFINER でないのは、データを読まない計算と、減らさない・超えないためのトリガーだけ
    expect(rows.filter((r) => !r.prosecdef).map((r) => r.proname)).toEqual([
      "pet_affection_max_points",
      "pet_affection_never_decreases",
      "pet_affection_settings",
      "pet_affection_stage",
      "pet_affection_within_max",
    ]);
  });

  it("利用者が分からない状態ではなでる・選ぶを拒否し、anon は呼べない", async () => {
    await expect(asUser(sql, null, (tx) => tx`select * from public.touch_pet(${YUNO})`)).rejects.toThrow(/not authenticated/);
    await expect(asUser(sql, null, (tx) => tx`select public.set_bath_buddy(${YUNO})`)).rejects.toThrow(/not authenticated/);
    expect(await asUser(sql, null, (tx) => tx`select * from public.my_pet_affection()`)).toHaveLength(0);
    for (const call of [
      (tx: postgres.TransactionSql) => tx`select * from public.touch_pet(${YUNO})`,
      (tx: postgres.TransactionSql) => tx`select public.set_bath_buddy(${YUNO})`,
      (tx: postgres.TransactionSql) => tx`select * from public.my_pet_affection()`,
      (tx: postgres.TransactionSql) => tx`select * from public.my_affection_status()`,
    ]) {
      await expect(asRole(sql, "anon", call)).rejects.toThrow(/permission denied/);
    }
  });

  it("他人の記録の完了・他人の子では、好感度が付かない", async () => {
    const [a, b] = [await newUser(), await newUser()];
    await grant(b, "pet_02");
    await expect(finish(a, await openRecord(b, "2026-12-19T12:00:00Z"))).rejects.toThrow(/not found/);
    await expect(touch(a, "pet_02")).rejects.toThrow(/pet not owned/);
    expect(await points(a)).toEqual({});
    expect(await points(b)).toEqual({});
  });

  it("アカウントを消すと、好感度・履歴・選んだ子も消える", async () => {
    const user = await newUser();
    await setBuddy(user, YUNO);
    await touch(user);
    await finish(user, await openRecord(user, "2026-12-20T12:00:00Z"));
    await sql`delete from auth.users where id = ${user}`;
    for (const table of TABLES) {
      expect(await sql`select 1 from ${sql("public." + table)} where user_id = ${user}`).toHaveLength(0);
    }
  });
});
