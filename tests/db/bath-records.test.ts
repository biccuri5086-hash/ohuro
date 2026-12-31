// 入浴予定時刻・入浴開始・自己申告の記録（Issue #119）の RLS・権限・記録の規則の検証。
// 「本人は可能 / 他人は不可 / 未ログインは不可」（SECURITY.md 3 章・TEST_PLAN.md）と、時刻をサーバーで決めること
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asRole, asUser, createTestDatabase, type Sql } from "./helpers";

let sql: Sql;
let drop: () => Promise<void>;
const alice = randomUUID();
const bob = randomUUID();

beforeAll(async () => {
  ({ sql, drop } = await createTestDatabase());
  await sql`insert into auth.users (id) values (${alice}), (${bob})`;
});
afterAll(async () => {
  await drop?.();
});

/** いまの時刻が現地で 0 時台になる、固定の時差の時間帯（Etc/GMT は符号が逆） */
function zoneAtLocalMidnightHour(now = new Date()): string {
  const h = now.getUTCHours();
  const offset = h === 0 ? 0 : h <= 12 ? -h : 24 - h; // 現地 = UTC + offset が 0 時台
  if (offset === 0) return "Etc/UTC";
  return offset > 0 ? `Etc/GMT-${offset}` : `Etc/GMT+${-offset}`;
}

describe("public.bath_plans・bath_records（Issue #119）", () => {
  it("どちらのテーブルも RLS が有効で、強制もされている", async () => {
    const rows = await sql`
      select c.relname, c.relrowsecurity, c.relforcerowsecurity from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname in ('bath_plans', 'bath_records') order by c.relname`;
    expect(rows).toEqual([
      { relname: "bath_plans", relrowsecurity: true, relforcerowsecurity: true },
      { relname: "bath_records", relrowsecurity: true, relforcerowsecurity: true },
    ]);
  });

  it("本人は予定時刻を設定・変更でき、時刻は分単位にそろう", async () => {
    const rows = await asUser(sql, alice, async (tx) => {
      await tx`select public.set_bath_plan(${"21:30:45"}::time, ${"Asia/Tokyo"})`;
      await tx`select public.set_bath_plan(${"22:00"}::time, ${"Asia/Tokyo"})`;
      return tx`select user_id, planned_time, time_zone from public.bath_plans`;
    });
    expect(rows).toEqual([{ user_id: alice, planned_time: "22:00:00", time_zone: "Asia/Tokyo" }]);
  });

  it("知らない時間帯の名前は拒否する", async () => {
    await expect(asUser(sql, alice, (tx) => tx`select public.set_bath_plan(${"21:00"}::time, ${"Mars/Olympus"})`)).rejects.toThrow(
      /invalid time zone/,
    );
    await expect(asUser(sql, alice, (tx) => tx`select public.record_bath_start(${"Not/AZone"})`)).rejects.toThrow(/invalid time zone/);
  });

  it("本人は予定を消せるが、テーブルに直接は書き込めない", async () => {
    const left = await asUser(sql, alice, async (tx) => {
      await tx`select public.set_bath_plan(${"21:00"}::time, ${"Asia/Tokyo"})`;
      await tx`delete from public.bath_plans where user_id = ${alice}`;
      return tx`select 1 from public.bath_plans`;
    });
    expect(left).toHaveLength(0);
    await expect(
      asUser(sql, alice, (tx) => tx`insert into public.bath_plans (user_id, planned_time, time_zone) values (${alice}, ${"21:00"}, ${"Asia/Tokyo"})`),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asUser(sql, alice, (tx) => tx`insert into public.bath_records (user_id, bath_date, time_zone) values (${alice}, current_date, ${"Asia/Tokyo"})`),
    ).rejects.toThrow(/permission denied/);
    await expect(asUser(sql, alice, (tx) => tx`update public.bath_records set started_at = now() - interval '1 hour'`)).rejects.toThrow(
      /permission denied/,
    );
    await expect(asUser(sql, alice, (tx) => tx`delete from public.bath_records`)).rejects.toThrow(/permission denied/);
  });

  it("予定なしでも開始を記録でき、時刻は DB が決め、遅延は空になる", async () => {
    const row = await asUser(sql, alice, async (tx) => {
      const [r] = await tx`select * from public.record_bath_start(${"Asia/Tokyo"})`;
      const [{ now }] = (await tx`select now() as now`) as unknown as [{ now: Date }];
      return { r: r!, now };
    });
    expect(row.r.user_id).toBe(alice);
    expect(row.r.planned_at).toBeNull();
    expect(row.r.delay_seconds).toBeNull();
    expect((row.r.started_at as Date).getTime()).toBe(row.now.getTime());
    expect(row.r.photo_check_result).toBeNull();
  });

  it("予定があれば、記録した予定時刻と開始の差（遅延）を記録から計算できる", async () => {
    const r = await asUser(sql, alice, async (tx) => {
      // 現地の今から 10 分前を予定にする → 遅延は約 +600 秒
      await tx`select public.set_bath_plan(((now() at time zone 'Asia/Tokyo') - interval '10 minutes')::time, ${"Asia/Tokyo"})`;
      const [row] = await tx`select * from public.record_bath_start(${"Etc/UTC"})`;
      return row!;
    });
    expect(r.time_zone).toBe("Asia/Tokyo"); // 予定の時間帯を使う（引数ではなく）
    expect(r.delay_seconds).toBeGreaterThanOrEqual(540);
    expect(r.delay_seconds).toBeLessThanOrEqual(660);
    expect(r.delay_seconds).toBe(Math.round(((r.started_at as Date).getTime() - (r.planned_at as Date).getTime()) / 1000));
  });

  it("予定より前に始めると遅延は負の値になる", async () => {
    const r = await asUser(sql, alice, async (tx) => {
      await tx`select public.set_bath_plan(((now() at time zone 'Asia/Tokyo') + interval '20 minutes')::time, ${"Asia/Tokyo"})`;
      const [row] = await tx`select * from public.record_bath_start(${"Asia/Tokyo"})`;
      return row!;
    });
    expect(r.delay_seconds).toBeLessThan(0);
    expect(r.delay_seconds).toBeGreaterThanOrEqual(-21 * 60);
  });

  it("日付をまたいだ入浴（予定 23:50・開始 0 時台）は、前日の予定に対する遅延として記録する", async () => {
    const tz = zoneAtLocalMidnightHour();
    const r = await asUser(sql, alice, async (tx) => {
      await tx`select public.set_bath_plan(${"23:50"}::time, ${tz})`;
      const [row] = await tx`
        select rec.*, ((now() at time zone 'Asia/Tokyo') - interval '4 hours')::date as app_day
        from public.record_bath_start(${tz}) rec`;
      return row!;
    });
    // 0 時台に実行していることの確認（テストの前提）
    expect(r.delay_seconds).toBeGreaterThan(0);
    expect(r.delay_seconds).toBeLessThan(70 * 60 + 5);
    // 入浴日は予定の日付ではなく、日本時間の朝 4 時区切り（D-263-3）。境目の確認は bath-day.test.ts
    expect((r.bath_date as Date).toISOString().slice(0, 10)).toBe((r.app_day as Date).toISOString().slice(0, 10));
  });

  it("同じ入浴日に二度押しても、記録は 1 件で開始時刻は変わらない", async () => {
    const rows = await asUser(sql, alice, async (tx) => {
      const [a] = await tx`select * from public.record_bath_start(${"Asia/Tokyo"})`;
      const [b] = await tx`select * from public.record_bath_start(${"Asia/Tokyo"})`;
      const all = await tx`select id from public.bath_records`;
      return { a: a!, b: b!, all };
    });
    expect(rows.all).toHaveLength(1);
    expect(rows.b.id).toBe(rows.a.id);
    expect((rows.b.started_at as Date).getTime()).toBe((rows.a.started_at as Date).getTime());
  });

  it("本人は完了を記録でき、完了時刻は開始以降になる", async () => {
    const result = await asUser(sql, alice, async (tx) => {
      const [s] = await tx`select * from public.record_bath_start(${"Asia/Tokyo"})`;
      const [f] = await tx`select * from public.record_bath_finish(${s!.id})`;
      return { s: s!, f: f! };
    });
    expect(result.f.finished_at).not.toBeNull();
    expect((result.f.finished_at as Date).getTime()).toBeGreaterThanOrEqual((result.s.started_at as Date).getTime());
  });

  it("完了済みの記録は、もう一度完了にできない（完了時刻は変わらない）", async () => {
    const [rec] = await sql`
      insert into public.bath_records (user_id, bath_date, time_zone, started_at, finished_at)
      values (${alice}, date '2000-01-01', ${"Asia/Tokyo"}, now() - interval '2 hours', now() - interval '1 hour')
      returning id, finished_at`;
    try {
      await expect(asUser(sql, alice, (tx) => tx`select public.record_bath_finish(${rec!.id})`)).rejects.toThrow(/already finished/);
      const [after] = await sql`select finished_at from public.bath_records where id = ${rec!.id}`;
      expect((after!.finished_at as Date).getTime()).toBe((rec!.finished_at as Date).getTime());
    } finally {
      await sql`delete from public.bath_records where id = ${rec!.id}`;
    }
  });

  it("他人の記録は読めず、完了にもできない", async () => {
    // bob の記録を管理者として用意する
    const [rec] = await sql`
      insert into public.bath_records (user_id, bath_date, time_zone) values (${bob}, current_date, ${"Asia/Tokyo"}) returning id`;
    await sql`insert into public.bath_plans (user_id, planned_time, time_zone) values (${bob}, ${"21:00"}, ${"Asia/Tokyo"})`;
    try {
      const seen = await asUser(sql, alice, async (tx) => ({
        records: await tx`select id from public.bath_records`,
        plans: await tx`select user_id from public.bath_plans`,
      }));
      expect(seen.records).toHaveLength(0);
      expect(seen.plans).toHaveLength(0);
      await expect(asUser(sql, alice, (tx) => tx`select public.record_bath_finish(${rec!.id})`)).rejects.toThrow(/not found/);
      const deleted = await asUser(sql, alice, (tx) => tx`delete from public.bath_plans where user_id = ${bob} returning user_id`);
      expect(deleted).toHaveLength(0);
      const [still] = await sql`select finished_at from public.bath_records where id = ${rec!.id}`;
      expect(still!.finished_at).toBeNull();
    } finally {
      await sql`delete from public.bath_records where user_id = ${bob}`;
      await sql`delete from public.bath_plans where user_id = ${bob}`;
    }
  });

  it("写真チェックの結果は自己申告と別の列で、利用者は書き込めない", async () => {
    const cols = await sql`
      select column_name from information_schema.columns
      where table_schema = 'public' and table_name = 'bath_records' and column_name like 'photo_check%' order by column_name`;
    expect(cols.map((c) => c.column_name)).toEqual(["photo_check_model_version", "photo_check_result", "photo_checked_at"]);
    await expect(
      asUser(sql, alice, (tx) => tx`update public.bath_records set photo_check_result = ${"passed"}, photo_checked_at = now()`),
    ).rejects.toThrow(/permission denied/);
    // 結果と判定時刻は必ずそろう・値は決まったものだけ
    await expect(
      sql`insert into public.bath_records (user_id, bath_date, time_zone, photo_check_result) values (${bob}, current_date, ${"Asia/Tokyo"}, ${"passed"})`,
    ).rejects.toThrow(/check constraint/);
    await expect(
      sql`insert into public.bath_records (user_id, bath_date, time_zone, photo_check_result, photo_checked_at) values (${bob}, current_date, ${"Asia/Tokyo"}, ${"ok"}, now())`,
    ).rejects.toThrow(/check constraint/);
  });

  it("ログインしていない人（anon）は読めず、関数も呼べない", async () => {
    await expect(asRole(sql, "anon", (tx) => tx`select * from public.bath_records`)).rejects.toThrow(/permission denied/);
    await expect(asRole(sql, "anon", (tx) => tx`select * from public.bath_plans`)).rejects.toThrow(/permission denied/);
    await expect(asRole(sql, "anon", (tx) => tx`select public.record_bath_start(${"Asia/Tokyo"})`)).rejects.toThrow(/permission denied/);
    await expect(asRole(sql, "anon", (tx) => tx`select public.set_bath_plan(${"21:00"}::time, ${"Asia/Tokyo"})`)).rejects.toThrow(
      /permission denied/,
    );
  });

  it("利用者が分からない状態（authenticated だが sub なし）では関数が拒否する", async () => {
    await expect(asUser(sql, null, (tx) => tx`select public.record_bath_start(${"Asia/Tokyo"})`)).rejects.toThrow(/not authenticated/);
    await expect(asUser(sql, null, (tx) => tx`select public.set_bath_plan(${"21:00"}::time, ${"Asia/Tokyo"})`)).rejects.toThrow(
      /not authenticated/,
    );
  });

  it("アカウントを消すと予定と記録も消える", async () => {
    const temp = randomUUID();
    await sql`insert into auth.users (id) values (${temp})`;
    await sql`insert into public.bath_plans (user_id, planned_time, time_zone) values (${temp}, ${"21:00"}, ${"Asia/Tokyo"})`;
    await sql`insert into public.bath_records (user_id, bath_date, time_zone) values (${temp}, current_date, ${"Asia/Tokyo"})`;
    await sql`delete from auth.users where id = ${temp}`;
    expect(await sql`select 1 from public.bath_plans where user_id = ${temp}`).toHaveLength(0);
    expect(await sql`select 1 from public.bath_records where user_id = ${temp}`).toHaveLength(0);
  });
});
