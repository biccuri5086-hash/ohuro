// 入浴の完了で付くコイン（Issue #271。D-213-2・D-263-3）の検証。
// 完了の記録と付与が同じトランザクションであること、1 日 1 回分までであること、利用者が量や付与を操作できないこと
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { COIN_REASON_BATH_FINISH, COIN_REWARD_BATH_FINISH, COIN_REWARD_PHOTO_BONUS } from "@/lib/game/coins";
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

/** 本人として実行し、確定する（asUser は巻き戻すため、同時実行・再送の確認にはこちらを使う） */
async function commitAsUser<T>(userId: string, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return (await sql.begin(async (tx) => {
    await tx.unsafe("set local role authenticated");
    await tx`select set_config('request.jwt.claim.sub', ${userId}, true)`;
    return fn(tx);
  })) as T;
}

const finish = (userId: string, recordId: string) =>
  commitAsUser(userId, async (tx) => (await tx`select * from public.record_bath_finish(${recordId})`)[0]!);

/** まだ完了していない記録を、開始時刻を決めて作る（管理者の接続）。bathDate は bath_day を入れる前の行を再現するときに変える */
async function openRecord(userId: string, startedAt: string, opts: { bathDate?: string; plannedAt?: string } = {}): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into public.bath_records (user_id, bath_date, time_zone, planned_at, started_at)
    values (${userId}, coalesce(${opts.bathDate ?? null}::date, public.bath_day(${startedAt}::timestamptz)), ${"Asia/Tokyo"},
            ${opts.plannedAt ?? null}, ${startedAt})
    returning id`;
  return String(row!.id);
}

const ledger = (userId: string) =>
  sql`select amount, reason, idempotency_key, bath_record_id::text as bath_record_id from public.coin_ledger where user_id = ${userId} order by id`;
const finishedAt = async (recordId: string) =>
  (await sql`select finished_at from public.bath_records where id = ${recordId}`)[0]!.finished_at as Date | null;

describe("入浴の完了でコインが付く（Issue #271）", () => {
  it("アプリと同じ流れ（開始 → 完了）で、その記録に 1,000 コイン【仮】が 1 回付き、本人が残高と台帳を読める", async () => {
    const user = await newUser();
    const seen = await asUser(sql, user, async (tx) => {
      const [s] = await tx`select * from public.record_bath_start(${"Asia/Tokyo"})`;
      const before = await tx`select public.my_coin_balance()::int as b`;
      const [f] = await tx`select * from public.record_bath_finish(${s!.id})`;
      const rows = await tx`select amount, reason from public.coin_ledger where bath_record_id = ${s!.id}`;
      const after = await tx`select public.my_coin_balance()::int as b`;
      return { s: s!, f: f!, before: before[0]!.b, rows, after: after[0]!.b };
    });
    expect(seen.before).toBe(0); // 開始だけでは付かない
    expect(seen.f.id).toBe(seen.s.id);
    expect(seen.f.finished_at).not.toBeNull();
    expect(seen.rows).toEqual([{ amount: 1000, reason: COIN_REASON_BATH_FINISH }]);
    expect(seen.after).toBe(1000);
  });

  it("DB の量の設定と、コードの設定値（COIN_REWARD_BATH_FINISH）が一致する", async () => {
    const [row] = await sql`select public.bath_finish_coin_amount() as amount`;
    expect(row!.amount).toBe(COIN_REWARD_BATH_FINISH);
    expect(COIN_REWARD_BATH_FINISH).toBe(1000);
  });

  it("完了を再送しても増えない（2 回目は拒否され、台帳は 1 行のまま）", async () => {
    const user = await newUser();
    const rec = await openRecord(user, "2026-12-10T12:00:00Z");
    await finish(user, rec);
    await expect(finish(user, rec)).rejects.toThrow(/already finished/);
    expect(await ledger(user)).toEqual([
      { amount: 1000, reason: "bath_finish", idempotency_key: "bath_finish:2026-12-10", bath_record_id: rec },
    ]);
  });

  it("完了を同時に何度押しても、成功は 1 回で、1 回分だけ付く", async () => {
    const user = await newUser();
    const rec = await openRecord(user, "2026-12-10T12:00:00Z");
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => finish(user, rec)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await ledger(user)).toHaveLength(1);
    expect(await getCoinBalance(sql, user)).toBe(1000);
  });

  it("サーバーの付与（awardBathFinishCoins）と重ねても、2 回は付かない", async () => {
    const user = await newUser();
    const rec = await openRecord(user, "2026-12-10T12:00:00Z");
    await finish(user, rec);
    const again = await awardBathFinishCoins(sql, { userId: user, bathRecordId: rec });
    expect(again.amount).toBe(1000);
    expect(await ledger(user)).toHaveLength(1);
  });
});

describe("1 日（日本時間の朝 4 時区切り）に 1 回分まで（D-213-2・D-263-3）", () => {
  // bath_day を入れる前の決め方では、同じ時間帯の開始でも入浴日が分かれることがあった
  const sameDayPair = async (user: string) => [
    await openRecord(user, "2026-12-10T12:00:00Z", { bathDate: "2026-12-10" }),
    await openRecord(user, "2026-12-10T13:00:00Z", { bathDate: "2026-12-11" }),
  ];

  it("同じ日の記録が 2 件あっても 1 回分だけ。2 件目の完了そのものは成功する", async () => {
    const user = await newUser();
    const [first, second] = await sameDayPair(user);
    await finish(user, first!);
    const row = await finish(user, second!);
    expect(row.finished_at).not.toBeNull();
    expect(await finishedAt(second!)).not.toBeNull();
    const rows = await ledger(user);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.bath_record_id).toBe(first); // 2 件目の記録の行は無い（アプリは「もらった」と出さない）
    expect(await getCoinBalance(sql, user)).toBe(1000);
  });

  it("同じ日の 2 件を同時に完了しても、両方の完了が残り、付くのは 1 回分", async () => {
    const user = await newUser();
    const pair = await sameDayPair(user);
    await Promise.all(pair.map((id) => finish(user, id)));
    for (const id of pair) expect(await finishedAt(id)).not.toBeNull();
    expect(await ledger(user)).toHaveLength(1);
  });

  it("同じ日の 2 件目は、サーバーの付与（awardBathFinishCoins）を通しても増えない", async () => {
    const user = await newUser();
    const [first, second] = await sameDayPair(user);
    await finish(user, first!);
    await finish(user, second!);
    await awardBathFinishCoins(sql, { userId: user, bathRecordId: second! });
    expect(await getCoinBalance(sql, user)).toBe(1000);
  });

  it("開始が朝 3:59 と 4:00 なら別の日で、それぞれに付く。0 時をまたいでも同じ日", async () => {
    const user = await newUser();
    const before = await openRecord(user, "2026-12-10T03:59:59+09:00");
    const after = await openRecord(user, "2026-12-10T04:00:00+09:00");
    const pastMidnight = await openRecord(user, "2026-12-11T00:30:00+09:00", { bathDate: "2026-12-11" });
    for (const id of [before, after, pastMidnight]) await finish(user, id);
    expect((await ledger(user)).map((r) => [r.idempotency_key, r.bath_record_id])).toEqual([
      ["bath_finish:2026-12-09", before],
      ["bath_finish:2026-12-10", after],
    ]);
  });

  it("日付の書式の設定（DateStyle）が違う接続からでも、同じ日は 1 回分", async () => {
    const user = await newUser();
    const [first, second] = await sameDayPair(user);
    await finish(user, first!);
    await commitAsUser(user, async (tx) => {
      await tx.unsafe("set local datestyle = 'German'");
      return tx`select public.record_bath_finish(${second!})`;
    });
    expect(await ledger(user)).toHaveLength(1);
  });

  it("別の利用者の同じ日の分には影響しない", async () => {
    const [a, b] = [await newUser(), await newUser()];
    await finish(a, await openRecord(a, "2026-12-10T12:00:00Z"));
    await finish(b, await openRecord(b, "2026-12-10T12:00:00Z"));
    expect(await getCoinBalance(sql, a)).toBe(1000);
    expect(await getCoinBalance(sql, b)).toBe(1000);
  });
});

describe("量が変わらないこと（先延ばしで得をしない）", () => {
  it.each([
    ["予定なし", undefined],
    ["5 時間遅れ", "2026-12-10T07:00:00Z"],
    ["予定どおり", "2026-12-10T12:00:00Z"],
    ["1 時間早い", "2026-12-10T13:00:00Z"],
  ])("予定と開始の差で変わらない: %s", async (_name, plannedAt) => {
    const user = await newUser();
    await finish(user, await openRecord(user, "2026-12-10T12:00:00Z", { plannedAt }));
    expect(await getCoinBalance(sql, user)).toBe(1000);
  });

  // 撮影ボーナス（#284）は別の行で付く。入浴のコインの行は、写真チェックの結果に関係なく同じ量
  it.each([
    ["passed", COIN_REWARD_PHOTO_BONUS],
    ["failed", 0],
    ["undetermined", 0],
  ])("写真チェックの結果で変わらない: %s", async (result, bonus) => {
    const user = await newUser();
    const rec = await openRecord(user, "2026-12-10T12:00:00Z");
    await sql`update public.bath_records set photo_check_result = ${result}, photo_checked_at = now() where id = ${rec}`;
    await finish(user, rec);
    const rows = await sql`select amount from public.coin_ledger where user_id = ${user} and reason = 'bath_finish'`;
    expect(rows.map((r) => r.amount)).toEqual([1000]);
    expect(await getCoinBalance(sql, user)).toBe(1000 + bonus);
  });
});

describe("利用者がコインを作れないこと（RLS・権限）", () => {
  it("利用者・anon は、付与の関数も量の設定も呼べず、台帳に書けない", async () => {
    const user = await newUser();
    const rec = await openRecord(user, "2026-12-10T12:00:00Z");
    const attempts: ((tx: postgres.TransactionSql) => Promise<unknown>)[] = [
      (tx) => tx`select public.award_bath_finish_coins(${user}, ${rec})`,
      (tx) => tx`select public.bath_finish_coin_amount()`,
      (tx) => tx`select public.award_coins(${user}, 1000, ${"bath_finish"}, ${"hack"})`,
      (tx) => tx`insert into public.coin_ledger (user_id, amount, reason, idempotency_key) values (${user}, 1000, ${"bath_finish"}, ${"hack"})`,
    ];
    for (const attempt of attempts) {
      await expect(asUser(sql, user, attempt)).rejects.toThrow(/permission denied/);
      await expect(asRole(sql, "anon", attempt)).rejects.toThrow(/permission denied/);
    }
    expect(await ledger(user)).toHaveLength(0);
  });

  it("他人の記録は完了できず、どちらにもコインが付かない。anon・利用者が分からない状態でも完了できない", async () => {
    const [owner, other] = [await newUser(), await newUser()];
    const rec = await openRecord(owner, "2026-12-10T12:00:00Z");
    await expect(finish(other, rec)).rejects.toThrow(/not found/);
    await expect(asRole(sql, "anon", (tx) => tx`select public.record_bath_finish(${rec})`)).rejects.toThrow(/permission denied/);
    await expect(asUser(sql, null, (tx) => tx`select public.record_bath_finish(${rec})`)).rejects.toThrow(/not authenticated/);
    expect(await finishedAt(rec)).toBeNull();
    expect(await ledger(owner)).toHaveLength(0);
    expect(await ledger(other)).toHaveLength(0);
  });

  it("他人の台帳の行は、入浴の記録の番号を指定しても読めない", async () => {
    const [owner, other] = [await newUser(), await newUser()];
    const rec = await openRecord(owner, "2026-12-10T12:00:00Z");
    await finish(owner, rec);
    expect(await asUser(sql, other, (tx) => tx`select amount from public.coin_ledger where bath_record_id = ${rec}`)).toHaveLength(0);
    expect(await asUser(sql, owner, (tx) => tx`select amount from public.coin_ledger where bath_record_id = ${rec}`)).toHaveLength(1);
  });

  it("関数は SECURITY DEFINER と空の search_path のまま。引数に量を受け取るものを利用者に公開していない", async () => {
    const rows = await sql`
      select proname, prosecdef, proconfig, pg_get_function_identity_arguments(oid) as args from pg_catalog.pg_proc
      where oid in ('public.record_bath_finish(bigint)'::regprocedure, 'public.award_bath_finish_coins(uuid, bigint)'::regprocedure)
      order by proname`;
    expect(rows).toEqual([
      { proname: "award_bath_finish_coins", prosecdef: true, proconfig: ['search_path=""'], args: "p_user_id uuid, p_bath_record_id bigint" },
      { proname: "record_bath_finish", prosecdef: true, proconfig: ['search_path=""'], args: "p_record_id bigint" },
    ]);
  });
});

describe("付与に失敗したとき", () => {
  it("完了の記録も残らず（両方とも無し）、原因がなくなればやり直せて 1 回分付く", async () => {
    const user = await newUser();
    const rec = await openRecord(user, "2026-12-10T12:00:00Z");
    // 使い捨てのテスト DB の中でだけ、台帳への書き込みを失敗させる
    await sql.unsafe(`
      create function public.test_ledger_failure() returns trigger language plpgsql as $$ begin raise exception 'ledger unavailable'; end $$;
      create trigger test_ledger_failure before insert on public.coin_ledger for each row execute function public.test_ledger_failure();`);
    try {
      await expect(finish(user, rec)).rejects.toThrow(/ledger unavailable/);
      expect(await finishedAt(rec)).toBeNull();
      expect(await ledger(user)).toHaveLength(0);
    } finally {
      await sql.unsafe("drop trigger test_ledger_failure on public.coin_ledger; drop function public.test_ledger_failure();");
    }
    await finish(user, rec);
    expect(await finishedAt(rec)).not.toBeNull();
    expect(await getCoinBalance(sql, user)).toBe(1000);
  });
});
