// 入浴日の区切り（Issue #264・DECISIONS.md D-263-3）の検証。
// 1 日は日本時間の朝 4 時から翌日の 3 時 59 分まで。端末の時間帯や入浴予定ではなく、DB が決めた開始時刻で決まる。
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asRole, asUser, createTestDatabase, type Sql } from "./helpers";

/** 現地の時差が 26 時間違う 2 つの時間帯（Etc/GMT は符号が逆）。同じ時刻でも暦の日付が必ず違う */
const FAR_EAST = "Etc/GMT-14";
const FAR_WEST = "Etc/GMT+12";

describe("時間帯や予定を変えても、同じ時刻の記録は 1 件（Issue #264 の再現）", () => {
  let sql: Sql;
  let drop: () => Promise<void>;
  const alice = randomUUID();

  beforeAll(async () => {
    ({ sql, drop } = await createTestDatabase());
    await sql`insert into auth.users (id) values (${alice})`;
  });
  afterAll(async () => {
    await drop?.();
  });

  it("予定がないとき、呼び出しの時間帯を変えても 2 件目は作れない", async () => {
    const { ids, count } = await asUser(sql, alice, async (tx) => {
      const [a] = await tx`select * from public.record_bath_start(${FAR_EAST})`;
      const [b] = await tx`select * from public.record_bath_start(${FAR_WEST})`;
      const all = await tx`select id from public.bath_records`;
      return { ids: [a!.id, b!.id], count: all.length };
    });
    expect(count).toBe(1);
    expect(ids[1]).toBe(ids[0]);
  });

  it("入浴予定の時間帯を変えても 2 件目は作れない", async () => {
    const count = await asUser(sql, alice, async (tx) => {
      await tx`select public.set_bath_plan(${"12:00"}::time, ${FAR_EAST})`;
      await tx`select public.record_bath_start(${FAR_EAST})`;
      await tx`select public.set_bath_plan(${"12:00"}::time, ${FAR_WEST})`;
      await tx`select public.record_bath_start(${FAR_WEST})`;
      return (await tx`select id from public.bath_records`).length;
    });
    expect(count).toBe(1);
  });
});

// 時刻を固定するテスト。使い捨てのテスト DB の中でだけ、record_bath_start の「いま」を設定値に差し替える
// （マイグレーションの関数の本文をそのまま使い、now() を読む 1 行だけを置き換える）
describe("入浴日は日本時間の朝 4 時で区切る（時刻を固定。D-263-3）", () => {
  let sql: Sql;
  let drop: () => Promise<void>;
  const alice = randomUUID();

  beforeAll(async () => {
    ({ sql, drop } = await createTestDatabase());
    await sql`insert into auth.users (id) values (${alice})`;
    const [fn] = await sql`select pg_get_functiondef('public.record_bath_start(text)'::regprocedure) as def`;
    const original = fn!.def as string;
    const marker = "v_now timestamptz := now();";
    expect(original).toContain(marker);
    await sql.unsafe(original.replace(marker, "v_now timestamptz := current_setting('test.now')::timestamptz;"));
  });
  afterAll(async () => {
    await drop?.();
  });

  type Plan = { time: string; zone: string };
  type Press = { at: string; zone?: string; plan?: Plan };

  /** 指定した時刻に順に「開始」を押したときに返る記録と、最後に残った件数（すべて 1 つのトランザクションで、最後に巻き戻す） */
  async function press(presses: Press[]) {
    return asUser(sql, alice, async (tx) => {
      const rows = [];
      for (const p of presses) {
        if (p.plan) await tx`select public.set_bath_plan(${p.plan.time}::time, ${p.plan.zone})`;
        await tx`select set_config('test.now', ${p.at}, true)`;
        const [row] = await tx`
          select rec.id, rec.bath_date::text as bath_date, rec.time_zone, rec.planned_at, rec.started_at, rec.delay_seconds
          from public.record_bath_start(${p.zone ?? "Asia/Tokyo"}) rec`;
        rows.push(row!);
      }
      const count = (await tx`select id from public.bath_records`).length;
      return { rows, count };
    });
  }

  it("3:59 は前の日、4:00 は当日になる", async () => {
    const { rows, count } = await press([{ at: "2030-01-10T03:59:59.999+09:00" }, { at: "2030-01-10T04:00:00+09:00" }]);
    expect(rows.map((r) => r.bath_date)).toEqual(["2030-01-09", "2030-01-10"]);
    expect(count).toBe(2);
  });

  it("0 時をまたいでも同じ入浴日（23:50 と 翌 0:10 は 1 件）", async () => {
    const { rows, count } = await press([{ at: "2030-01-09T23:50:00+09:00" }, { at: "2030-01-10T00:10:00+09:00" }]);
    expect(rows[0]!.bath_date).toBe("2030-01-09");
    expect(rows[1]!.id).toBe(rows[0]!.id);
    expect(count).toBe(1);
  });

  it("同じ暦の日でも、区切りをまたぐ 0:30 と 22:00 は別の入浴日", async () => {
    const { rows, count } = await press([{ at: "2030-01-10T00:30:00+09:00" }, { at: "2030-01-10T22:00:00+09:00" }]);
    expect(rows.map((r) => r.bath_date)).toEqual(["2030-01-09", "2030-01-10"]);
    expect(count).toBe(2);
  });

  it("端末の時間帯が日本の外でも、入浴日は日本時間で決まる", async () => {
    const { rows } = await press([{ at: "2030-01-10T12:00:00+09:00", zone: "America/New_York" }]);
    expect(rows[0]!.bath_date).toBe("2030-01-10");
    expect(rows[0]!.time_zone).toBe("America/New_York"); // 表示に使う時間帯は今までどおり
  });

  it("予定の時刻を変えても、同じ時刻なら同じ入浴日で 2 件目は作れない", async () => {
    // 0:30 の時点で、予定 13:00 は前日が、予定 12:00 は当日が最も近い（以前は入浴日が分かれた）
    const at = "2030-01-10T00:30:00+09:00";
    const { rows, count } = await press([
      { at, plan: { time: "13:00", zone: "Asia/Tokyo" } },
      { at, plan: { time: "12:00", zone: "Asia/Tokyo" } },
    ]);
    expect(rows.map((r) => r.bath_date)).toEqual(["2030-01-09", "2030-01-09"]);
    expect(count).toBe(1);
  });

  // 遅延時間は製品の主要な指標。記録する予定時刻は「開始に最も近い予定の時刻」のままで、入浴日の区切りに影響されない
  it.each([
    ["0 時をまたぐ遅れ（予定 23:30・開始 0:10）", "23:30", "Asia/Tokyo", "2030-01-10T00:10:00+09:00", "2030-01-09T23:30:00+09:00", 2400],
    ["予定より前（予定 0:30・開始 23:40）", "00:30", "Asia/Tokyo", "2030-01-09T23:40:00+09:00", "2030-01-10T00:30:00+09:00", -3000],
    ["区切りの直前の遅れ（予定 21:00・開始 3:30）", "21:00", "Asia/Tokyo", "2030-01-10T03:30:00+09:00", "2030-01-09T21:00:00+09:00", 23400],
    ["区切りの直前で予定より前（予定 4:30・開始 3:50）", "04:30", "Asia/Tokyo", "2030-01-10T03:50:00+09:00", "2030-01-10T04:30:00+09:00", -2400],
    ["予定の時間帯が日本の外", "21:00", "America/New_York", "2030-01-10T21:15:00-05:00", "2030-01-10T21:00:00-05:00", 900],
  ])("予定時刻と遅れは変わらない: %s", async (_name, time, zone, at, plannedAt, delay) => {
    const { rows } = await press([{ at, plan: { time, zone } }]);
    expect((rows[0]!.planned_at as Date).toISOString()).toBe(new Date(plannedAt).toISOString());
    expect((rows[0]!.started_at as Date).toISOString()).toBe(new Date(at).toISOString());
    expect(rows[0]!.delay_seconds).toBe(delay);
    expect(rows[0]!.time_zone).toBe(zone);
  });

  it.each([
    ["予定 0:30・開始 23:40 は、開始した日", "00:30", "Asia/Tokyo", "2030-01-09T23:40:00+09:00", "2030-01-09"],
    ["予定 4:30・開始 3:50 は、前の日", "04:30", "Asia/Tokyo", "2030-01-10T03:50:00+09:00", "2030-01-09"],
    ["予定の時間帯が日本の外でも日本時間（開始は日本の 1/11 11:15）", "21:00", "America/New_York", "2030-01-10T21:15:00-05:00", "2030-01-11"],
  ])("予定があっても、入浴日は開始した時刻で決まる: %s", async (_name, time, zone, at, bathDate) => {
    const { rows } = await press([{ at, plan: { time, zone } }]);
    expect(rows[0]!.bath_date).toBe(bathDate);
  });
});

describe("区切りの関数と権限（D-263-3）", () => {
  let sql: Sql;
  let drop: () => Promise<void>;

  beforeAll(async () => {
    ({ sql, drop } = await createTestDatabase());
  });
  afterAll(async () => {
    await drop?.();
  });

  it("接続の時間帯の設定に関係なく、同じ時刻は同じ日になる", async () => {
    const days = await sql.begin(async (tx) => {
      const result: string[] = [];
      for (const zone of [FAR_EAST, FAR_WEST]) {
        await tx.unsafe(`set local time zone '${zone}'`);
        const [row] = await tx`
          select public.bath_day(${"2030-01-10T03:59:00+09:00"}::timestamptz)::text as before,
                 public.bath_day(${"2030-01-10T04:00:00+09:00"}::timestamptz)::text as after`;
        result.push(`${row!.before} ${row!.after}`);
      }
      return result;
    });
    expect(days).toEqual(["2030-01-09 2030-01-10", "2030-01-09 2030-01-10"]);
  });

  it("区切りの関数は、利用者（authenticated・anon）には呼ばせない", async () => {
    for (const role of ["authenticated", "anon"] as const) {
      await expect(asRole(sql, role, (tx) => tx`select public.bath_day(now())`)).rejects.toThrow(/permission denied/);
    }
  });

  it("record_bath_start は、SECURITY DEFINER と空の search_path のまま", async () => {
    const [fn] = await sql`
      select prosecdef, proconfig from pg_catalog.pg_proc where oid = 'public.record_bath_start(text)'::regprocedure`;
    expect(fn).toEqual({ prosecdef: true, proconfig: ['search_path=""'] });
  });
});
