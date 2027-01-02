// 月のスタンプカード（Issue #342・D-337-2）の検証。
// 月の回数は入浴の完了の記録から 1 日（bath_day）1 回までで数え、月の区切りは日本時間の毎月 1 日の朝 4 時【仮】。
// 3・5・7・10 回【仮】に届いたら、入浴の完了と同じトランザクションでサーバーがコインを付け、月・節目ごとに 1 回だけであること。
// 休んでも数が減らないこと、本人だけが読めること、利用者が書けないことを確かめる。量は【仮】の設定値（500・1,000・1,000・2,000）で書いている
import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { COIN_REASON_BATH_FINISH, COIN_REASON_MONTHLY_STAMP } from "@/lib/game/coins";
import { asRole, asUser, createTestDatabase, type Sql } from "./helpers";

/** 節目と量【仮】（DB の設定値と一致することを下で確かめる） */
const SETTINGS: [number, number][] = [
  [3, 500],
  [5, 1000],
  [7, 1000],
  [10, 2000],
];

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
const finish = (user: string, id: string) => commitAsUser(user, (tx) => tx`select * from public.record_bath_finish(${id})`);

/** まだ完了していない記録を、開始時刻を決めて作る（管理者の接続）。bathDate は bath_day を入れる前の行（同じ日に 2 件）を再現するときに変える */
async function openRecord(user: string, started: string, bathDate?: string): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into public.bath_records (user_id, bath_date, time_zone, started_at)
    values (${user}, coalesce(${bathDate ?? null}::date, public.bath_day(${started}::timestamptz)), ${"Asia/Tokyo"}, ${started})
    returning id`;
  return String(row!.id);
}
/** 記録を作って完了する */
async function bathAt(user: string, started: string, bathDate?: string): Promise<string> {
  const id = await openRecord(user, started, bathDate);
  await finish(user, id);
  return id;
}
/** 2026 年 12 月の dd 日の 21:00（日本時間）に入浴して完了する */
const decDay = (user: string, dd: number) => bathAt(user, `2026-12-${String(dd).padStart(2, "0")}T21:00:00+09:00`);

/** 月のスタンプの台帳の行 [冪等キー, 量] */
const stampsOf = async (user: string) =>
  (
    await sql`select idempotency_key, amount from public.coin_ledger
      where user_id = ${user} and reason = ${COIN_REASON_MONTHLY_STAMP} order by id`
  ).map((r) => [r.idempotency_key, r.amount]);
const countOf = async (user: string, month: string) =>
  (await sql`select public.monthly_bath_count(${user}, ${month}::date) as n`)[0]!.n as number;

describe("月のスタンプの設定値（Issue #342）", () => {
  it("節目 3・5・7・10 回と量 500・1,000・1,000・2,000【仮】が、DB の 1 か所にある", async () => {
    const rows = await sql`select threshold, amount from public.monthly_stamp_settings() order by threshold`;
    expect(rows.map((r) => [r.threshold, r.amount])).toEqual(SETTINGS);
  });

  it("月の区切りは入浴日（朝 4 時区切り）の月: 1 日の 3:59 は前の月、4:00 からその月", async () => {
    const [r] = await sql`select
      public.bath_month('2027-01-01T03:59:59+09:00') as before,
      public.bath_month('2027-01-01T04:00:00+09:00') as after,
      public.bath_month('2026-12-01T04:00:00+09:00') as dec_start`;
    expect([r!.before, r!.after, r!.dec_start].map((d: Date) => d.toISOString().slice(0, 10))).toEqual([
      "2026-12-01",
      "2027-01-01",
      "2026-12-01",
    ]);
  });
});

describe("数え方（Issue #342）", () => {
  it("2 回目までは付かず、3 回目の完了で 500 が付く（入浴のコインはいつもどおり）", async () => {
    const user = await newUser();
    await decDay(user, 1);
    await decDay(user, 2);
    expect(await stampsOf(user)).toEqual([]);
    expect(await countOf(user, "2026-12-01")).toBe(2);
    await decDay(user, 3);
    expect(await stampsOf(user)).toEqual([["monthly_stamp:2026-12:3", 500]]);
    const finishes = await sql`select count(*)::int as n from public.coin_ledger where user_id = ${user} and reason = ${COIN_REASON_BATH_FINISH}`;
    expect(finishes[0]!.n).toBe(3);
  });

  it("同じ日に 2 件（日付の決め方が古い記録）は 1 回と数える", async () => {
    const user = await newUser();
    await bathAt(user, "2026-12-05T21:00:00+09:00");
    // 同じ入浴日（12/5）の 2 件目。bath_date だけ古い決め方で別の日になっている
    await bathAt(user, "2026-12-05T22:00:00+09:00", "2026-12-06");
    expect(await countOf(user, "2026-12-01")).toBe(1);
    await decDay(user, 7);
    expect(await countOf(user, "2026-12-01")).toBe(2);
    expect(await stampsOf(user)).toEqual([]);
    await decDay(user, 8);
    expect(await stampsOf(user)).toEqual([["monthly_stamp:2026-12:3", 500]]);
  });

  it("3 回目の日の 2 件目を完了しても、もう一度は付かない", async () => {
    const user = await newUser();
    await decDay(user, 1);
    await decDay(user, 2);
    await decDay(user, 3);
    await bathAt(user, "2026-12-03T23:00:00+09:00", "2026-12-04");
    expect(await countOf(user, "2026-12-01")).toBe(3);
    expect(await stampsOf(user)).toEqual([["monthly_stamp:2026-12:3", 500]]);
  });

  it("完了していない記録は数えない", async () => {
    const user = await newUser();
    await decDay(user, 1);
    await decDay(user, 2);
    await openRecord(user, "2026-12-03T21:00:00+09:00");
    expect(await countOf(user, "2026-12-01")).toBe(2);
    expect(await stampsOf(user)).toEqual([]);
  });

  it("休んだ日があっても数は減らない（1・2 日の後に 20 日まで休み、20 日で 3 回目）", async () => {
    const user = await newUser();
    await decDay(user, 1);
    await decDay(user, 2);
    await decDay(user, 20);
    expect(await countOf(user, "2026-12-01")).toBe(3);
    expect(await stampsOf(user)).toEqual([["monthly_stamp:2026-12:3", 500]]);
    await decDay(user, 28);
    expect(await countOf(user, "2026-12-01")).toBe(4);
    expect(await stampsOf(user)).toEqual([["monthly_stamp:2026-12:3", 500]]);
  });
});

describe("月の境目（Issue #342）", () => {
  /** 2026 年 11 月の dd 日の 21:00（日本時間）に入浴して完了する */
  const novDay = (user: string, dd: number) => bathAt(user, `2026-11-${String(dd).padStart(2, "0")}T21:00:00+09:00`);

  it("1 日の 3:59 の入浴は前の月の回数に入り、前の月の 3 回目として付く", async () => {
    const user = await newUser();
    await novDay(user, 28);
    await novDay(user, 29);
    await bathAt(user, "2026-12-01T03:59:00+09:00");
    expect(await countOf(user, "2026-11-01")).toBe(3);
    expect(await countOf(user, "2026-12-01")).toBe(0);
    expect(await stampsOf(user)).toEqual([["monthly_stamp:2026-11:3", 500]]);
  });

  it("1 日の 4:00 の入浴は新しい月の 1 回目で、前の月の回数は増えない", async () => {
    const user = await newUser();
    await novDay(user, 28);
    await novDay(user, 29);
    await bathAt(user, "2026-12-01T04:00:00+09:00");
    expect(await countOf(user, "2026-11-01")).toBe(2);
    expect(await countOf(user, "2026-12-01")).toBe(1);
    expect(await stampsOf(user)).toEqual([]);
  });

  it("新しい月は 0 から数え直し、前の月に付いたコインは消えない", async () => {
    const user = await newUser();
    for (const d of [1, 2, 3]) await novDay(user, d);
    for (const d of [1, 2]) await decDay(user, d);
    expect(await countOf(user, "2026-12-01")).toBe(2);
    expect(await stampsOf(user)).toEqual([["monthly_stamp:2026-11:3", 500]]);
    await decDay(user, 3);
    expect(await stampsOf(user)).toEqual([
      ["monthly_stamp:2026-11:3", 500],
      ["monthly_stamp:2026-12:3", 500],
    ]);
  });
});

describe("5・7・10 回の節目（Issue #342）", () => {
  it("節目に届いた完了でだけ付き、10 回で月の合計 4,500。11 回目からは付かない", async () => {
    const user = await newUser();
    const after: number[] = [];
    for (let d = 1; d <= 11; d++) {
      await decDay(user, d);
      after.push((await stampsOf(user)).length);
    }
    expect(after).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 3, 4, 4]);
    expect(await stampsOf(user)).toEqual(SETTINGS.map(([n, a]) => [`monthly_stamp:2026-12:${n}`, a]));
    const [t] = await sql`select sum(amount)::int as s from public.coin_ledger where user_id = ${user} and reason = ${COIN_REASON_MONTHLY_STAMP}`;
    expect(t!.s).toBe(4500);
  });
});

describe("冪等・同じ取引（Issue #342）", () => {
  it("3 回目の完了を再送しても、同時に送っても、スタンプのコインは 1 回分", async () => {
    const user = await newUser();
    await decDay(user, 1);
    await decDay(user, 2);
    const id = await openRecord(user, "2026-12-03T21:00:00+09:00");
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => finish(user, id)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    await expect(finish(user, id)).rejects.toThrow(/already finished/);
    expect(await stampsOf(user)).toEqual([["monthly_stamp:2026-12:3", 500]]);
  });

  it("別の日の 2 件（3 回目と 4 回目）を同時に完了しても、3 回の分は 1 回だけ付き、数は 4", async () => {
    const user = await newUser();
    await decDay(user, 1);
    await decDay(user, 2);
    const a = await openRecord(user, "2026-12-03T21:00:00+09:00");
    const b = await openRecord(user, "2026-12-04T21:00:00+09:00");
    const results = await Promise.allSettled([finish(user, a), finish(user, b)]);
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    expect(await countOf(user, "2026-12-01")).toBe(4);
    expect(await stampsOf(user)).toEqual([["monthly_stamp:2026-12:3", 500]]);
  });

  it("付与の関数を何度呼んでも、台帳は増えず最初の行が返る", async () => {
    const user = await newUser();
    await decDay(user, 1);
    await decDay(user, 2);
    const id = await decDay(user, 3);
    const again = await sql`select amount, idempotency_key from public.award_monthly_stamp_coins(${user}, ${id})`;
    expect(again.map((r) => [r.idempotency_key, r.amount])).toEqual([["monthly_stamp:2026-12:3", 500]]);
    expect(await stampsOf(user)).toHaveLength(1);
  });

  it("届いているのに付いていない節目（このマイグレーションより前の完了）は、次の完了で同じ月の分だけ付く", async () => {
    const user = await newUser();
    // 前の月の完了（台帳なし）は、さかのぼって付けない
    for (const d of [1, 2, 3]) {
      await sql`insert into public.bath_records (user_id, bath_date, time_zone, started_at, finished_at)
        values (${user}, ${`2026-11-0${d}`}, ${"Asia/Tokyo"}, ${`2026-11-0${d}T21:00:00+09:00`}, ${`2026-11-0${d}T21:30:00+09:00`})`;
    }
    // 今の月の完了 4 件（台帳なし。付与の仕組みが入る前を再現）
    for (const d of [1, 2, 3, 4]) {
      await sql`insert into public.bath_records (user_id, bath_date, time_zone, started_at, finished_at)
        values (${user}, ${`2026-12-0${d}`}, ${"Asia/Tokyo"}, ${`2026-12-0${d}T21:00:00+09:00`}, ${`2026-12-0${d}T21:30:00+09:00`})`;
    }
    await decDay(user, 5);
    expect(await stampsOf(user)).toEqual([
      ["monthly_stamp:2026-12:3", 500],
      ["monthly_stamp:2026-12:5", 1000],
    ]);
  });

  it("スタンプの付与に失敗したら、完了も入浴のコインも巻き戻る（やり直せる）", async () => {
    const user = await newUser();
    await decDay(user, 1);
    await decDay(user, 2);
    const id = await openRecord(user, "2026-12-03T21:00:00+09:00");
    const [fn] = await sql`select pg_get_functiondef('public.monthly_stamp_settings()'::regprocedure) as def`;
    const original = fn!.def as string;
    expect(original).toContain("(3, 500)");
    try {
      await sql.unsafe(original.replace("(3, 500)", "(3, 0)"));
      await expect(finish(user, id)).rejects.toThrow(/must be positive/);
    } finally {
      await sql.unsafe(original);
    }
    const [r] = await sql`select finished_at from public.bath_records where id = ${id}`;
    expect(r!.finished_at).toBeNull();
    const finishes = await sql`select count(*)::int as n from public.coin_ledger where user_id = ${user} and reason = ${COIN_REASON_BATH_FINISH}`;
    expect(finishes[0]!.n).toBe(2);
    await finish(user, id);
    expect(await stampsOf(user)).toEqual([["monthly_stamp:2026-12:3", 500]]);
  });
});

describe("本人だけが読める・利用者は書けない（Issue #342）", () => {
  /**
   * 今の月（bath_month(now())）の 1〜n 日に完了した記録を作り、付与の関数を呼ぶ（管理者の接続）。
   * 完了の時刻を now() にする record_bath_finish では、月の初めに実行すると未来の日の記録を完了できないため
   */
  async function bathThisMonth(user: string, n: number): Promise<void> {
    for (let d = 1; d <= n; d++) {
      const [r] = await sql<{ id: string }[]>`
        with t as (
          select (public.bath_month(now()) + ${d - 1}::int + time '21:00') at time zone 'Asia/Tokyo' as started
        )
        insert into public.bath_records (user_id, bath_date, time_zone, started_at, finished_at)
        select ${user}, public.bath_day(t.started), 'Asia/Tokyo', t.started, t.started + interval '30 minutes' from t
        returning id::text as id`;
      await sql`select * from public.award_monthly_stamp_coins(${user}, ${r!.id})`;
    }
  }

  it("my_monthly_stamp_card は本人の今月の回数と、付いた節目だけを返す。他人の分は数えない", async () => {
    const [owner, other] = [await newUser(), await newUser()];
    await bathThisMonth(owner, 3);
    const card = await asUser(sql, owner, (tx) => tx`select * from public.my_monthly_stamp_card()`);
    expect(card.map((r) => [r.bath_count, r.threshold, r.amount, r.awarded])).toEqual([
      [3, 3, 500, true],
      [3, 5, 1000, false],
      [3, 7, 1000, false],
      [3, 10, 2000, false],
    ]);
    const otherCard = await asUser(sql, other, (tx) => tx`select * from public.my_monthly_stamp_card()`);
    expect(otherCard.map((r) => [r.bath_count, r.awarded])).toEqual([
      [0, false],
      [0, false],
      [0, false],
      [0, false],
    ]);
  });

  it("ログインしていない利用者・anon は読めない", async () => {
    await expect(asUser(sql, null, (tx) => tx`select * from public.my_monthly_stamp_card()`)).rejects.toThrow(/not authenticated/);
    await expect(asRole(sql, "anon", (tx) => tx`select * from public.my_monthly_stamp_card()`)).rejects.toThrow(/permission denied/);
  });

  it("利用者は、付与・数え方・設定値・月の関数を呼べない（他人の回数も数えられない）", async () => {
    const [owner, other] = [await newUser(), await newUser()];
    for (const d of [1, 2, 3]) await decDay(owner, d);
    const [rec] = await sql`select id::text as id from public.bath_records where user_id = ${owner} order by id limit 1`;
    for (const q of [
      (tx: postgres.TransactionSql) => tx`select * from public.award_monthly_stamp_coins(${other}, ${rec!.id})`,
      (tx: postgres.TransactionSql) => tx`select * from public.award_monthly_stamp_coins(${owner}, ${rec!.id})`,
      (tx: postgres.TransactionSql) => tx`select public.monthly_bath_count(${owner}, '2026-12-01')`,
      (tx: postgres.TransactionSql) => tx`select * from public.monthly_stamp_settings()`,
      (tx: postgres.TransactionSql) => tx`select public.bath_month(now())`,
      (tx: postgres.TransactionSql) => tx`select public.monthly_stamp_key('2026-12-01', 3)`,
    ]) {
      await expect(asUser(sql, other, q)).rejects.toThrow(/permission denied/);
      await expect(asRole(sql, "anon", q)).rejects.toThrow(/permission denied/);
    }
  });

  it("利用者は月のスタンプの台帳の行を直接書けない（自分の分も他人の分も）", async () => {
    const [owner, other] = [await newUser(), await newUser()];
    for (const user of [owner, other]) {
      await expect(
        asUser(
          sql,
          other,
          (tx) => tx`insert into public.coin_ledger (user_id, amount, reason, idempotency_key)
            values (${user}, 2000, ${COIN_REASON_MONTHLY_STAMP}, 'monthly_stamp:2026-12:10')`,
        ),
      ).rejects.toThrow(/permission denied|row-level security/);
    }
    expect(await stampsOf(owner)).toEqual([]);
    expect(await stampsOf(other)).toEqual([]);
  });

  it("他人の記録では付与の関数が断る（管理者の接続でも）", async () => {
    const [owner, other] = [await newUser(), await newUser()];
    const id = await decDay(owner, 1);
    await expect(sql`select * from public.award_monthly_stamp_coins(${other}, ${id})`).rejects.toThrow(/not found/);
    expect(await stampsOf(other)).toEqual([]);
  });

  it("他人の記録を完了にできず、他人の月の回数は増えない", async () => {
    const [owner, other] = [await newUser(), await newUser()];
    await decDay(owner, 1);
    await decDay(owner, 2);
    const id = await openRecord(owner, "2026-12-03T21:00:00+09:00");
    await expect(finish(other, id)).rejects.toThrow(/not found/);
    expect(await countOf(owner, "2026-12-01")).toBe(2);
    expect(await countOf(other, "2026-12-01")).toBe(0);
    expect(await stampsOf(owner)).toEqual([]);
  });
});
