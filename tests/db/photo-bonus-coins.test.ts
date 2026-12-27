// 写真チェックに通った入浴の撮影ボーナス（Issue #284・D-213-1・D-231-1）の検証。
// 端末から受け取るのは「通った」ことだけで、量と回数は DB が決めること。通らなくても入浴のコインは変わらないこと。
import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { COIN_REASON_BATH_FINISH, COIN_REASON_PHOTO_BONUS, COIN_REWARD_BATH_FINISH, COIN_REWARD_PHOTO_BONUS } from "@/lib/game/coins";
import { CLASSIFIER_VERSION } from "@/lib/photo-check/config";
import { asRole, asUser, createTestDatabase, type Sql } from "./helpers";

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
async function openRecord(user: string, bathDate: string, startedAt: string): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into public.bath_records (user_id, bath_date, time_zone, started_at)
    values (${user}, ${bathDate}, ${"Asia/Tokyo"}, ${startedAt}) returning id`;
  return String(row!.id);
}
/** 利用者として実行し、確定する */
async function commitAsUser<T>(user: string, fn: (tx: postgres.TransactionSql) => Promise<T>) {
  return sql.begin(async (tx) => {
    await tx`select set_config('request.jwt.claim.sub', ${user}, true)`;
    await tx.unsafe("set local role authenticated");
    return fn(tx);
  });
}
const pass = (user: string, id: string, model = CLASSIFIER_VERSION) =>
  commitAsUser(user, (tx) => tx`select * from public.record_bath_photo_check(${id}, ${model})`);
const finish = (user: string, id: string) => commitAsUser(user, (tx) => tx`select * from public.record_bath_finish(${id})`);
const ledgerOf = (user: string) => sql`select amount, reason, bath_record_id::text as rec from public.coin_ledger where user_id = ${user} order by id`;

describe("撮影ボーナス（Issue #284）", () => {
  it("アプリと同じ流れ（開始 → 通ったことを記録 → 完了）で、1,000 と 250【仮】が付き、残高は 1,250", async () => {
    const user = await newUser();
    const seen = await asUser(sql, user, async (tx) => {
      const [s] = await tx`select id from public.record_bath_start(${"Asia/Tokyo"})`;
      const [p] = await tx`select * from public.record_bath_photo_check(${s!.id}, ${CLASSIFIER_VERSION})`;
      const mid = await tx`select public.my_coin_balance()::int as b`;
      await tx`select * from public.record_bath_finish(${s!.id})`;
      const after = await tx`select public.my_coin_balance()::int as b`;
      return { p: [p!.photo_check_result, p!.photo_check_model_version, p!.photo_checked_at instanceof Date], mid: mid[0]!.b, after: after[0]!.b };
    });
    expect(seen).toEqual({ p: ["passed", CLASSIFIER_VERSION, true], mid: 0, after: 1250 });
  });

  it("DB の量とコードの設定値が一致し、合わせて 1.25 倍になる", async () => {
    const [r] = await sql`select public.bath_photo_bonus_coin_reward() as n`;
    expect(r!.n).toBe(COIN_REWARD_PHOTO_BONUS);
    expect((COIN_REWARD_BATH_FINISH + COIN_REWARD_PHOTO_BONUS) / COIN_REWARD_BATH_FINISH).toBe(1.25);
  });

  it("撮らない・通らないときは、入浴のコインだけが付く", async () => {
    const user = await newUser();
    const a = await openRecord(user, "2026-12-10", "2026-12-10T21:00:00+09:00");
    await finish(user, a);
    const b = await openRecord(user, "2026-12-11", "2026-12-11T21:00:00+09:00");
    await sql`update public.bath_records set photo_check_result = 'failed', photo_checked_at = now() where id = ${b}`;
    await finish(user, b);
    expect(await ledgerOf(user)).toEqual([a, b].map((rec) => ({ amount: COIN_REWARD_BATH_FINISH, reason: COIN_REASON_BATH_FINISH, rec })));
  });

  it("何度送っても 1 回分で、最初の記録は変わらない。完了を同時に送っても 1 回分", async () => {
    const user = await newUser();
    const id = await openRecord(user, "2026-12-10", "2026-12-10T21:00:00+09:00");
    const [first] = await pass(user, id);
    const [second] = await pass(user, id, "another-model");
    expect(second).toEqual(first);
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => finish(user, id)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await ledgerOf(user)).toEqual([
      { amount: COIN_REWARD_BATH_FINISH, reason: COIN_REASON_BATH_FINISH, rec: id },
      { amount: COIN_REWARD_PHOTO_BONUS, reason: COIN_REASON_PHOTO_BONUS, rec: id },
    ]);
  });

  it("完了した後の記録・他人の記録・ない記録には付けられない", async () => {
    const [user, other] = [await newUser(), await newUser()];
    const id = await openRecord(user, "2026-12-10", "2026-12-10T21:00:00+09:00");
    await expect(pass(other, id)).rejects.toThrow(/not found/);
    await expect(pass(user, "999999999")).rejects.toThrow(/not found/);
    await finish(user, id);
    await expect(pass(user, id)).rejects.toThrow(/already finished/);
    expect(await ledgerOf(user)).toHaveLength(1);
    const [row] = await sql`select photo_check_result from public.bath_records where id = ${id}`;
    expect(row!.photo_check_result).toBeNull();
  });

  it("同じ「1 日」に 2 件の記録があっても（日付の決め方が古い記録）、ボーナスは 1 日 1 回", async () => {
    const user = await newUser();
    const a = await openRecord(user, "2026-12-10", "2026-12-10T21:00:00+09:00");
    const b = await openRecord(user, "2026-12-11", "2026-12-11T01:00:00+09:00");
    await pass(user, a);
    await pass(user, b);
    await finish(user, a);
    await finish(user, b);
    expect((await ledgerOf(user)).map((r) => r.reason)).toEqual([COIN_REASON_BATH_FINISH, COIN_REASON_PHOTO_BONUS]);
  });

  it("ボーナスの付与に失敗したら、完了も入浴のコインも巻き戻る（やり直せる）", async () => {
    const user = await newUser();
    const id = await openRecord(user, "2026-12-10", "2026-12-10T21:00:00+09:00");
    await pass(user, id);
    await sql.unsafe("create or replace function public.bath_photo_bonus_coin_reward() returns integer language sql immutable set search_path = '' as 'select 0'");
    await expect(finish(user, id)).rejects.toThrow(/must be positive/);
    await sql.unsafe("create or replace function public.bath_photo_bonus_coin_reward() returns integer language sql immutable set search_path = '' as 'select 250'");
    expect(await ledgerOf(user)).toHaveLength(0);
    await finish(user, id);
    expect(await ledgerOf(user)).toHaveLength(2);
  });

  it("お湯わらしの経験値・ゆのすけの凸（Issue #288）は、写真チェックの結果に関係なく同じだけ付く", async () => {
    const result = async (passed: boolean) => {
      const user = await newUser();
      // 9 日分の完了を置き、10 日目で凸が 1 つ進むことも見る
      for (let d = 1; d <= 9; d++) {
        await sql`insert into public.bath_records (user_id, bath_date, time_zone, started_at, finished_at)
          values (${user}, ${`2026-11-0${d}`}, ${"Asia/Tokyo"}, ${`2026-11-0${d}T21:00:00+09:00`}, ${`2026-11-0${d}T21:20:00+09:00`})`;
      }
      const id = await openRecord(user, "2026-12-10", "2026-12-10T21:00:00+09:00");
      if (passed) await pass(user, id);
      await finish(user, id);
      return sql`select item_id, exp, level, awakening from public.user_pets where user_id = ${user}`;
    };
    const withoutPhoto = await result(false);
    expect(withoutPhoto).toEqual([{ item_id: "pet_yunosuke", exp: 100, level: 3, awakening: 1 }]);
    expect(await result(true)).toEqual(withoutPhoto);
  });

  it("モデルの版の形が違うものは断る", async () => {
    const user = await newUser();
    const id = await openRecord(user, "2026-12-10", "2026-12-10T21:00:00+09:00");
    for (const bad of ["", "x".repeat(65), "日本語", "a b", "https://example.com"]) await expect(pass(user, id, bad)).rejects.toThrow(/invalid model/);
    await expect(commitAsUser(user, (tx) => tx`select public.record_bath_photo_check(${id}, null)`)).rejects.toThrow(/invalid model/);
  });

  it("権限: 記録の関数はログインした人だけ。量の関数は誰も呼べない。anon は何も呼べない", async () => {
    for (const [role, record] of [["anon", false], ["authenticated", true]] as const) {
      const [r] = await sql`select has_function_privilege(${role}, 'public.record_bath_photo_check(bigint, text)', 'execute') as record,
        has_function_privilege(${role}, 'public.bath_photo_bonus_coin_reward()', 'execute') as reward`;
      expect(r).toEqual({ record, reward: false });
    }
    await expect(asRole(sql, "authenticated", (tx) => tx`select public.record_bath_photo_check(1, ${CLASSIFIER_VERSION})`)).rejects.toThrow(/not authenticated/);
    const [f] = await sql`select prosecdef, proconfig from pg_proc where proname = 'record_bath_photo_check'`;
    expect(f).toEqual({ prosecdef: true, proconfig: ['search_path=""'] });
  });
});
