// 入浴の完了（record_bath_finish）でのコインの付与（Issue #271・D-213-2・D-263-3）の検証。
// 完了と付与を同じトランザクションで行うこと、1 回だけ・1 日 1 回分までであること、利用者がコインを作れないこと。
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bathFinishIdempotencyKey, COIN_REASON_BATH_FINISH, COIN_REWARD_BATH_FINISH } from "@/lib/game/coins";
import { awardBathFinishCoins, getCoinBalance } from "@/server/game/coins";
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

/** 開始だけを記録した入浴（管理者の接続で直接作る。時刻と入浴日を固定するため） */
async function openRecord(user: string, opts: { bathDate: string; startedAt: string; plannedAt?: string }): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into public.bath_records (user_id, bath_date, time_zone, planned_at, started_at)
    values (${user}, ${opts.bathDate}, ${"Asia/Tokyo"}, ${opts.plannedAt ?? null}, ${opts.startedAt}) returning id`;
  return String(row!.id);
}

/** 利用者として実行し、確定する（asUser は必ず巻き戻すので、確定した後の状態と別の接続どうしの競合を確かめるときに使う） */
async function commitAsUser<T>(user: string, fn: (tx: postgres.TransactionSql) => Promise<T>) {
  return sql.begin(async (tx) => {
    await tx`select set_config('request.jwt.claim.sub', ${user}, true)`;
    await tx.unsafe("set local role authenticated");
    return fn(tx);
  });
}
const finish = (user: string, id: string) => commitAsUser(user, (tx) => tx`select * from public.record_bath_finish(${id})`);
const ledgerOf = (user: string) =>
  sql`select amount, reason, idempotency_key, bath_record_id::text from public.coin_ledger where user_id = ${user} order by id`;
const finishedAt = async (id: string) => (await sql`select finished_at from public.bath_records where id = ${id}`)[0]!.finished_at as Date | null;

describe("入浴の完了でコインが付く（Issue #271）", () => {
  it("アプリと同じ流れ（開始 → 完了）で 1,000 コイン【仮】が付き、本人が台帳と残高から読める", async () => {
    const user = await newUser();
    const seen = await asUser(sql, user, async (tx) => {
      const [s] = await tx`select id from public.record_bath_start(${"Asia/Tokyo"})`;
      const before = await tx`select public.my_coin_balance()::int as b`;
      const [f] = await tx`select * from public.record_bath_finish(${s!.id})`;
      const rows = await tx`select amount from public.coin_ledger where bath_record_id = ${s!.id} and reason = ${COIN_REASON_BATH_FINISH}`;
      const after = await tx`select public.my_coin_balance()::int as b`;
      return { before: before[0]!.b, after: after[0]!.b, rows: rows.map((r) => r.amount), finished: f!.finished_at };
    });
    expect(seen).toEqual({ before: 0, after: 1000, rows: [1000], finished: expect.any(Date) });
  });

  it("DB の付与量と、サーバーの設定値・理由・冪等キーが一致する", async () => {
    const [r] = await sql`select public.bath_finish_coin_reward() as n`;
    expect(r!.n).toBe(COIN_REWARD_BATH_FINISH);
    const user = await newUser();
    const id = await openRecord(user, { bathDate: "2026-12-10", startedAt: "2026-12-10T21:00:00+09:00" });
    await finish(user, id);
    expect(await ledgerOf(user)).toEqual([
      { amount: COIN_REWARD_BATH_FINISH, reason: COIN_REASON_BATH_FINISH, idempotency_key: bathFinishIdempotencyKey(id), bath_record_id: id },
    ]);
  });

  it("もう一度完了を送っても増えない。サーバー側の付与（awardBathFinishCoins）を重ねても二重に付かない", async () => {
    const user = await newUser();
    const id = await openRecord(user, { bathDate: "2026-12-10", startedAt: "2026-12-10T21:00:00+09:00" });
    await finish(user, id);
    await expect(finish(user, id)).rejects.toThrow(/already finished/);
    const again = await awardBathFinishCoins(sql, { userId: user, bathRecordId: id });
    expect(again.amount).toBe(COIN_REWARD_BATH_FINISH);
    expect(await ledgerOf(user)).toHaveLength(1);
    expect(await getCoinBalance(sql, user)).toBe(COIN_REWARD_BATH_FINISH);
  });

  it("別の接続から同時に完了を送っても、成功は 1 回だけで、コインも 1 回分", async () => {
    const user = await newUser();
    const id = await openRecord(user, { bathDate: "2026-12-10", startedAt: "2026-12-10T21:00:00+09:00" });
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => finish(user, id)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    for (const r of results) if (r.status === "rejected") expect(String(r.reason)).toMatch(/already finished/);
    expect(await ledgerOf(user)).toHaveLength(1);
  });

  it("他人の記録・存在しない記録・未ログインでは、完了も付与もされない", async () => {
    const [alice, bob] = [await newUser(), await newUser()];
    const id = await openRecord(bob, { bathDate: "2026-12-10", startedAt: "2026-12-10T21:00:00+09:00" });
    await expect(finish(alice, id)).rejects.toThrow(/not found/);
    await expect(finish(alice, "999999999")).rejects.toThrow(/not found/);
    await expect(asUser(sql, null, (tx) => tx`select public.record_bath_finish(${id})`)).rejects.toThrow(/not authenticated/);
    await expect(asRole(sql, "anon", (tx) => tx`select public.record_bath_finish(${id})`)).rejects.toThrow(/permission denied/);
    expect(await finishedAt(id)).toBeNull();
    expect(await ledgerOf(alice)).toHaveLength(0);
    expect(await ledgerOf(bob)).toHaveLength(0);
  });

  it("付与量は遅延時間・開始の遅さで変わらない", async () => {
    const user = await newUser();
    const started = (day: string) => `2026-12-${day}T21:00:00+09:00`;
    const records = [
      await openRecord(user, { bathDate: "2026-12-10", startedAt: started("10"), plannedAt: "2026-12-10T15:00:00+09:00" }), // 6 時間後
      await openRecord(user, { bathDate: "2026-12-11", startedAt: started("11"), plannedAt: "2026-12-11T22:00:00+09:00" }), // 1 時間前
      await openRecord(user, { bathDate: "2026-12-12", startedAt: started("12") }), // 予定なし
    ];
    for (const id of records) await finish(user, id);
    expect((await ledgerOf(user)).map((r) => r.amount)).toEqual([1000, 1000, 1000]);
  });
});

describe("1 日（日本時間の朝 4 時区切り）に 1 回分まで（D-263-3）", () => {
  // 入浴日の決め方が変わる前（20261226000000 より前）の記録では、同じ「1 日」に始めた入浴日の違う記録が 2 件ありうる
  const first = { bathDate: "2026-12-20", startedAt: "2026-12-20T04:00:00+09:00" };
  const sameDay = { bathDate: "2026-12-21", startedAt: "2026-12-21T03:59:59+09:00" };
  const nextDay = { bathDate: "2026-12-22", startedAt: "2026-12-21T04:00:00+09:00" };

  it("同じ 1 日の 2 件目は、完了だけを記録してコインは付けない。次の 1 日の分は付く", async () => {
    const user = await newUser();
    const [a, b, c] = [await openRecord(user, first), await openRecord(user, sameDay), await openRecord(user, nextDay)];
    // 遅い方の記録を先に完了しても、付くのは 1 回分だけ
    await finish(user, b);
    await finish(user, a);
    await finish(user, c);
    expect((await ledgerOf(user)).map((r) => r.bath_record_id)).toEqual([b, c]);
    for (const id of [a, b, c]) expect(await finishedAt(id)).not.toBeNull();
  });

  it("同じ 1 日の 2 件を別の接続から同時に完了しても、コインは 1 回分", async () => {
    // 競合は毎回起きるとは限らないので、利用者を変えて繰り返す
    for (let i = 0; i < 8; i++) {
      const user = await newUser();
      const [a, b] = [await openRecord(user, first), await openRecord(user, sameDay)];
      await Promise.all([finish(user, a), finish(user, b)]);
      expect(await ledgerOf(user)).toHaveLength(1);
      expect(await finishedAt(a)).not.toBeNull();
      expect(await finishedAt(b)).not.toBeNull();
    }
  });

  it("他の利用者の付与や、同じ日の別の理由の行は、上限に数えない", async () => {
    const [user, other] = [await newUser(), await newUser()];
    await finish(other, await openRecord(other, first));
    const [a, b] = [await openRecord(user, first), await openRecord(user, sameDay)];
    await sql`update public.bath_records set finished_at = started_at where id = ${a}`;
    await sql`select public.award_coins(${user}, 7, ${"test_bonus"}, ${`test_bonus:${a}`}, ${a})`;
    await finish(user, b);
    expect((await ledgerOf(user)).map((r) => [r.reason, r.amount])).toEqual([["test_bonus", 7], ["bath_finish", 1000]]);
  });
});

describe("1 つの記録に、理由の違う付与を足せる（撮影ボーナスを後から足すための土台）", () => {
  it("理由が違えば 2 行目が付き、同じ理由は冪等キーが違っても最初の行を返す。直接の重複は一意索引が拒否する", async () => {
    const user = await newUser();
    const id = await openRecord(user, { bathDate: "2026-12-10", startedAt: "2026-12-10T21:00:00+09:00" });
    await finish(user, id);
    const award = (amount: number, reason: string, key: string) =>
      sql`select id, amount from public.award_coins(${user}, ${amount}, ${reason}, ${key}, ${id})`;
    const [bonus] = await award(7, "test_bonus", `test_bonus:${id}`);
    expect(bonus!.amount).toBe(7);
    expect((await award(9, "test_bonus", "other-key"))[0]!.id).toBe(bonus!.id);
    expect((await award(9, "bath_finish", "other-key"))[0]!.amount).toBe(1000);
    expect(await getCoinBalance(sql, user)).toBe(1007);
    await expect(
      sql`insert into public.coin_ledger (user_id, amount, reason, idempotency_key, bath_record_id) values (${user}, 1, ${"test_bonus"}, ${"direct"}, ${id})`,
    ).rejects.toThrow(/coin_ledger_bath_record_uidx/);
  });
});

describe("付与に失敗したとき（両方とも記録されず、やり直せる）", () => {
  it("完了の記録も巻き戻り、直った後にもう一度押すと、完了とコインの両方が付く", async () => {
    const user = await newUser();
    const id = await openRecord(user, { bathDate: "2026-12-10", startedAt: "2026-12-10T21:00:00+09:00" });
    const [fn] = await sql`select pg_get_functiondef('public.bath_finish_coin_reward()'::regprocedure) as def`;
    // 付与が失敗する状態を作る（award_coins は 0 を拒否する）
    await sql.unsafe((fn!.def as string).replace("select 1000", "select 0"));
    try {
      await expect(finish(user, id)).rejects.toThrow(/positive/);
      expect(await finishedAt(id)).toBeNull();
      expect(await ledgerOf(user)).toHaveLength(0);
    } finally {
      await sql.unsafe(fn!.def as string);
    }
    await finish(user, id);
    expect(await finishedAt(id)).not.toBeNull();
    expect((await ledgerOf(user)).map((r) => r.amount)).toEqual([1000]);
  });
});

describe("利用者はコインを作れない（権限）", () => {
  it("付与・付与量の関数は利用者も未ログインの人も呼べず、台帳にも直接書けない", async () => {
    const user = await newUser();
    const id = await openRecord(user, { bathDate: "2026-12-10", startedAt: "2026-12-10T21:00:00+09:00" });
    await finish(user, id);
    for (const role of ["anon", "authenticated"] as const) {
      const rows = await sql`
        select has_function_privilege(${role}, 'public.award_coins(uuid, integer, text, text, bigint)', 'execute') as award,
               has_function_privilege(${role}, 'public.bath_finish_coin_reward()', 'execute') as reward,
               has_function_privilege(${role}, 'public.record_bath_finish(bigint)', 'execute') as finish`;
      expect(rows[0], role).toEqual({ award: false, reward: false, finish: role === "authenticated" });
    }
    await expect(asUser(sql, user, (tx) => tx`select public.bath_finish_coin_reward()`)).rejects.toThrow(/permission denied/);
    await expect(asUser(sql, user, (tx) => tx`select public.award_coins(${user}, 1000, ${"photo"}, ${"x"}, ${id})`)).rejects.toThrow(/permission denied/);
    await expect(
      asUser(sql, user, (tx) => tx`insert into public.coin_ledger (user_id, amount, reason, idempotency_key) values (${user}, 1000, ${"x"}, ${"x"})`),
    ).rejects.toThrow(/permission denied/);
    await expect(asUser(sql, user, (tx) => tx`update public.coin_ledger set amount = 9999`)).rejects.toThrow(/permission denied/);
    // 台帳の行を消して受け取り直すこともできない
    await expect(asUser(sql, user, (tx) => tx`delete from public.coin_ledger`)).rejects.toThrow(/permission denied/);
    // service_role は付与できる（create or replace で権限が変わっていない）
    expect(await asRole(sql, "service_role", (tx) => tx`select public.award_coins(${user}, 1, ${"test"}, ${"svc"})`)).toHaveLength(1);
  });

  it("書き換えた関数も SECURITY DEFINER で search_path が空のまま", async () => {
    const rows = await sql`
      select proname, prosecdef, proconfig from pg_proc
      where pronamespace = 'public'::regnamespace and proname in ('award_coins', 'record_bath_finish') order by proname`;
    expect(rows).toEqual([
      { proname: "award_coins", prosecdef: true, proconfig: ['search_path=""'] },
      { proname: "record_bath_finish", prosecdef: true, proconfig: ['search_path=""'] },
    ]);
  });
});
