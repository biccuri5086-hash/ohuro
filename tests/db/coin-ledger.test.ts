// コイン台帳（Issue #162）の RLS・権限・付与の規則の検証。
// 「本人は可能 / 他人は不可 / 未ログインは不可」（SECURITY.md 3 章・TEST_PLAN.md）、冪等、残高の計算、境界
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { COIN_REWARD_BATH_FINISH } from "@/lib/game/coins";
import { awardBathFinishCoins, getCoinBalance } from "@/server/game/coins";
import { asRole, asUser, createTestDatabase, type Sql } from "./helpers";

let sql: Sql;
let drop: () => Promise<void>;
const alice = randomUUID();
const bob = randomUUID();

/** 入浴の記録を作る（管理者の接続で直接。planned_at を変えて遅延時間を変える）。finished なら完了済みにする */
async function makeRecord(user: string, opts: { date: string; startedAt?: string; plannedAt?: string | null; finished: boolean }): Promise<number> {
  const rows = await sql<{ id: string }[]>`
    insert into public.bath_records (user_id, bath_date, time_zone, planned_at, started_at, finished_at)
    values (${user}, ${opts.date}, ${"Asia/Tokyo"}, ${opts.plannedAt ?? null}, ${opts.startedAt ?? "2026-12-17T12:00:00Z"},
            ${opts.finished ? "2026-12-17T12:30:00Z" : null})
    returning id`;
  return Number(rows[0]!.id);
}

beforeAll(async () => {
  ({ sql, drop } = await createTestDatabase());
  await sql`insert into auth.users (id) values (${alice}), (${bob})`;
});
afterAll(async () => {
  await drop?.();
});

describe("public.coin_ledger（Issue #162）", () => {
  it("RLS が有効で、強制もされている", async () => {
    const rows = await sql`
      select c.relrowsecurity, c.relforcerowsecurity from pg_class c
      join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'coin_ledger'`;
    expect(rows).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }]);
  });

  it("入浴の完了に付与でき、同じ記録への 2 回目は増えない（冪等）", async () => {
    const rec = await makeRecord(alice, { date: "2026-12-17", finished: true });
    const first = await awardBathFinishCoins(sql, { userId: alice, bathRecordId: rec });
    const second = await awardBathFinishCoins(sql, { userId: alice, bathRecordId: rec });
    expect(first.amount).toBe(COIN_REWARD_BATH_FINISH);
    expect(second.ledgerId).toBe(first.ledgerId);
    expect(await sql`select 1 from public.coin_ledger where user_id = ${alice}`).toHaveLength(1);
    expect(await getCoinBalance(sql, alice)).toBe(COIN_REWARD_BATH_FINISH);
  });

  it("同時に何度呼んでも、1 回分だけ付与される", async () => {
    const rec = await makeRecord(bob, { date: "2026-12-17", finished: true });
    const results = await Promise.all(Array.from({ length: 6 }, () => awardBathFinishCoins(sql, { userId: bob, bathRecordId: rec })));
    expect(new Set(results.map((r) => r.ledgerId)).size).toBe(1);
    expect(await sql`select 1 from public.coin_ledger where user_id = ${bob}`).toHaveLength(1);
    expect(await getCoinBalance(sql, bob)).toBe(COIN_REWARD_BATH_FINISH);
  });

  it("付与量は遅延時間で変わらない（先延ばしで得をしない）", async () => {
    const carol = randomUUID();
    await sql`insert into auth.users (id) values (${carol})`;
    // 予定より大幅に遅い開始（3 時間遅れ）と、予定より前の開始（1 時間早い）
    const late = await makeRecord(carol, { date: "2026-12-10", plannedAt: "2026-12-17T09:00:00Z", finished: true });
    // 入浴のコインは 1 日 1 回分まで（Issue #271）なので、開始の日を分けて量だけを比べる
    const early = await makeRecord(carol, { date: "2026-12-11", startedAt: "2026-12-16T12:00:00Z", plannedAt: "2026-12-16T13:00:00Z", finished: true });
    const a = await awardBathFinishCoins(sql, { userId: carol, bathRecordId: late });
    const b = await awardBathFinishCoins(sql, { userId: carol, bathRecordId: early });
    expect(a.amount).toBe(COIN_REWARD_BATH_FINISH);
    expect(b.amount).toBe(COIN_REWARD_BATH_FINISH);
    expect(await getCoinBalance(sql, carol)).toBe(COIN_REWARD_BATH_FINISH * 2);
  });

  it("完了していない記録・他人の記録・存在しない記録には付与しない", async () => {
    const open = await makeRecord(alice, { date: "2026-12-18", finished: false });
    await expect(awardBathFinishCoins(sql, { userId: alice, bathRecordId: open })).rejects.toThrow(/not finished/);
    const bobsRecord = await makeRecord(bob, { date: "2026-12-18", finished: true });
    await expect(awardBathFinishCoins(sql, { userId: alice, bathRecordId: bobsRecord })).rejects.toThrow(/not found/);
    await expect(awardBathFinishCoins(sql, { userId: alice, bathRecordId: 999999 })).rejects.toThrow(/not found/);
  });

  it("写真チェックの結果は付与に影響しない（OPEN-1 は未確定。自己申告だけで同じ量）", async () => {
    const dave = randomUUID();
    await sql`insert into auth.users (id) values (${dave})`;
    const rec = await makeRecord(dave, { date: "2026-12-17", finished: true });
    await sql`update public.bath_records set photo_check_result = 'failed', photo_checked_at = now() where id = ${rec}`;
    const r = await awardBathFinishCoins(sql, { userId: dave, bathRecordId: rec });
    expect(r.amount).toBe(COIN_REWARD_BATH_FINISH);
  });

  it("不正な付与量（0・負）・欠けた引数は拒否する。台帳の制約も守られる", async () => {
    await expect(sql`select public.award_coins(${alice}, 0, ${"test"}, ${"k0"})`).rejects.toThrow(/positive/);
    await expect(sql`select public.award_coins(${alice}, -5, ${"test"}, ${"k-5"})`).rejects.toThrow(/positive/);
    await expect(sql`select public.award_coins(null, 5, ${"test"}, ${"k1"})`).rejects.toThrow(/required/);
    await expect(sql`select public.award_coins(${alice}, 5, ${"Bad Reason"}, ${"k2"})`).rejects.toThrow();
    await expect(sql`select public.award_coins(${alice}, 5, ${"test"}, ${""})`).rejects.toThrow();
    await expect(sql`select public.award_coins(${randomUUID()}, 5, ${"test"}, ${"k3"})`).rejects.toThrow(); // 存在しない利用者
    await expect(sql`insert into public.coin_ledger (user_id, amount, reason, idempotency_key) values (${alice}, 0, ${"test"}, ${"k4"})`).rejects.toThrow();
  });

  it("同じ冪等キーでの 2 回目は、量が違っても最初の行を返し、台帳を増やさない", async () => {
    const before = await getCoinBalance(sql, alice);
    const a = await sql`select * from public.award_coins(${alice}, 3, ${"test"}, ${"same-key"})`;
    const b = await sql`select * from public.award_coins(${alice}, 99, ${"test"}, ${"same-key"})`;
    expect(b[0]?.id).toBe(a[0]?.id);
    expect(await getCoinBalance(sql, alice)).toBe(before + 3);
  });

  it("残高は台帳の合計（消費は負の行）。他の利用者の台帳は混ざらない", async () => {
    const eve = randomUUID();
    await sql`insert into auth.users (id) values (${eve})`;
    await sql`insert into public.coin_ledger (user_id, amount, reason, idempotency_key) values (${eve}, 30, ${"test"}, ${"e1"}), (${eve}, -12, ${"test"}, ${"e2"})`;
    expect(await getCoinBalance(sql, eve)).toBe(18);
    expect(await getCoinBalance(sql, randomUUID())).toBe(0);
  });

  it("本人だけが自分の台帳と残高を読める（他人・未ログイン・anon は読めない）", async () => {
    const mine = await asUser(sql, alice, (tx) => tx`select user_id from public.coin_ledger`);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((r) => r.user_id === alice)).toBe(true);
    const bal = await asUser(sql, alice, (tx) => tx`select public.my_coin_balance()::int as b`);
    expect(bal[0]?.b).toBe(await getCoinBalance(sql, alice));
    expect(await asUser(sql, null, (tx) => tx`select 1 from public.coin_ledger`)).toHaveLength(0);
    const none = await asUser(sql, null, (tx) => tx`select public.my_coin_balance()::int as b`);
    expect(none[0]?.b).toBe(0);
    await expect(asRole(sql, "anon", (tx) => tx`select 1 from public.coin_ledger`)).rejects.toThrow(/permission denied/);
    await expect(asRole(sql, "anon", (tx) => tx`select public.my_coin_balance()`)).rejects.toThrow(/permission denied/);
  });

  it("利用者は台帳に直接書き込めず、付与・他人の残高の関数も呼べない（クライアントだけでコインを確定できない）", async () => {
    await expect(
      asUser(sql, alice, (tx) => tx`insert into public.coin_ledger (user_id, amount, reason, idempotency_key) values (${alice}, 1000, ${"test"}, ${"hack"})`),
    ).rejects.toThrow(/permission denied/);
    await expect(asUser(sql, alice, (tx) => tx`update public.coin_ledger set amount = 100000`)).rejects.toThrow(/permission denied/);
    await expect(asUser(sql, alice, (tx) => tx`delete from public.coin_ledger`)).rejects.toThrow(/permission denied/);
    await expect(asUser(sql, alice, (tx) => tx`select public.award_coins(${alice}, 10, ${"test"}, ${"hack2"})`)).rejects.toThrow(/permission denied/);
    await expect(asUser(sql, alice, (tx) => tx`select public.coin_balance(${bob})`)).rejects.toThrow(/permission denied/);
    await expect(asRole(sql, "anon", (tx) => tx`select public.award_coins(${alice}, 10, ${"test"}, ${"hack3"})`)).rejects.toThrow(/permission denied/);
    // service_role は呼べる（結果は巻き戻される）
    const ok = await asRole(sql, "service_role", (tx) => tx`select public.award_coins(${alice}, 1, ${"test"}, ${"svc"}) as r`);
    expect(ok).toHaveLength(1);
  });

  it("アカウントを消すと台帳も一緒に消える。入浴の記録だけが消えても台帳は残る", async () => {
    const frank = randomUUID();
    await sql`insert into auth.users (id) values (${frank})`;
    const rec = await makeRecord(frank, { date: "2026-12-17", finished: true });
    await awardBathFinishCoins(sql, { userId: frank, bathRecordId: rec });
    await sql`delete from public.bath_records where id = ${rec}`;
    expect(await getCoinBalance(sql, frank)).toBe(COIN_REWARD_BATH_FINISH); // 記録が消えても付与済みのコインは残る
    await sql`delete from auth.users where id = ${frank}`;
    expect(await sql`select 1 from public.coin_ledger where user_id = ${frank}`).toHaveLength(0);
  });
});
