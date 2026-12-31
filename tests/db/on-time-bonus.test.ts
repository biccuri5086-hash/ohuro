// 時間通りボーナス（Issue #341・D-337-1）の検証。
// 判定は DB が記録した開始時刻・記録した予定時刻・開始のときに写した予定の変更時刻だけで行い、アプリからは何も受け取らないこと。
// 入浴の完了と同じトランザクションで、1 日 1 回まで付くこと。対象外の日も入浴のコインと撮影ボーナスは変わらないこと。
// 時刻は【仮】の設定値（予定の 30 分後まで・200 コイン・予定の変更は開始の 3 時間より前）で書いている
import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  COIN_REASON_BATH_FINISH,
  COIN_REASON_ON_TIME_BONUS,
  COIN_REASON_PHOTO_BONUS,
  COIN_REWARD_BATH_FINISH,
  COIN_REWARD_PHOTO_BONUS,
} from "@/lib/game/coins";
import { CLASSIFIER_VERSION } from "@/lib/photo-check/config";
import { asRole, asUser, createTestDatabase, type Sql } from "./helpers";

/** 時間通りボーナスの量【仮】（DB の設定値と一致することを下で確かめる） */
const ON_TIME = 200;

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

type Times = { started: string; planned?: string | null; changed?: string | null; bathDate?: string };
/** まだ完了していない記録を、時刻を決めて作る（管理者の接続）。bathDate は bath_day を入れる前の行を再現するときに変える */
async function openRecord(user: string, t: Times): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into public.bath_records (user_id, bath_date, time_zone, planned_at, started_at, plan_changed_at)
    values (${user}, coalesce(${t.bathDate ?? null}::date, public.bath_day(${t.started}::timestamptz)), ${"Asia/Tokyo"},
            ${t.planned ?? null}, ${t.started}, ${t.changed ?? null})
    returning id`;
  return String(row!.id);
}
const ledgerOf = (user: string) =>
  sql`select amount, reason, idempotency_key, bath_record_id::text as rec from public.coin_ledger where user_id = ${user} order by id`;
const reasonsOf = async (user: string) => (await ledgerOf(user)).map((r) => [r.reason, r.amount]);

/** 記録を作って完了し、台帳の [理由, 量] を返す */
async function run(t: Times) {
  const user = await newUser();
  const id = await openRecord(user, t);
  await finish(user, id);
  return reasonsOf(user);
}

const BASE: [string, number] = [COIN_REASON_BATH_FINISH, COIN_REWARD_BATH_FINISH];
const BONUS: [string, number] = [COIN_REASON_ON_TIME_BONUS, ON_TIME];
// 予定 21:00（日本時間）。予定は前の日に決めてある（開始の 3 時間より十分前）
const PLAN = "2026-12-10T21:00:00+09:00";
const LONG_AGO = "2026-12-09T12:00:00+09:00";

describe("時間通りボーナスの設定値（Issue #341）", () => {
  it("幅 30 分・量 200・予定の変更から開始まで 3 時間【仮】が、DB の 1 か所にある", async () => {
    const [s] = await sql`select extract(epoch from late_window)::int as late, amount, extract(epoch from plan_lead)::int as lead
      from public.bath_on_time_bonus_settings()`;
    expect(s).toEqual({ late: 30 * 60, amount: ON_TIME, lead: 3 * 60 * 60 });
  });

  it("入浴のコインの量（bath_finish_coin_amount）は 1,000【仮】のまま", async () => {
    const [r] = await sql`select public.bath_finish_coin_amount() as n`;
    expect(r!.n).toBe(COIN_REWARD_BATH_FINISH);
  });
});

describe("幅の判定（Issue #341）", () => {
  it("幅の中（予定の 10 分後に開始）は、入浴のコインに加えて 200 が付く", async () => {
    expect(await run({ planned: PLAN, started: "2026-12-10T21:10:00+09:00", changed: LONG_AGO })).toEqual([BASE, BONUS]);
  });

  it("予定より大きく早い開始（6 時間前）でも、同じ入浴日の中なら付く", async () => {
    expect(await run({ planned: PLAN, started: "2026-12-10T15:00:00+09:00", changed: LONG_AGO })).toEqual([BASE, BONUS]);
  });

  it("予定の 30 分後ちょうどは付く", async () => {
    expect(await run({ planned: PLAN, started: "2026-12-10T21:30:00+09:00", changed: LONG_AGO })).toEqual([BASE, BONUS]);
  });

  it("予定の 30 分後を 1 秒でも過ぎると付かない", async () => {
    expect(await run({ planned: PLAN, started: "2026-12-10T21:30:01+09:00", changed: LONG_AGO })).toEqual([BASE]);
  });

  it("予定の 31 分後は付かない。入浴のコインはいつもどおり付く", async () => {
    expect(await run({ planned: PLAN, started: "2026-12-10T21:31:00+09:00", changed: LONG_AGO })).toEqual([BASE]);
  });

  it("予定が無い日は付かない。入浴のコインはいつもどおり付く", async () => {
    expect(await run({ planned: null, started: "2026-12-10T21:00:00+09:00", changed: null })).toEqual([BASE]);
  });

  it("予定の変更時刻が写っていない記録（このマイグレーションより前に開始した記録）は付かない", async () => {
    expect(await run({ planned: PLAN, started: "2026-12-10T21:00:00+09:00", changed: null })).toEqual([BASE]);
  });
});

describe("予定の直前の変更（Issue #341）", () => {
  it("予定を開始の 3 時間ちょうど前に変えた日は付かない。それより 1 秒前なら付く", async () => {
    const started = "2026-12-10T21:05:00+09:00";
    expect(await run({ planned: PLAN, started, changed: "2026-12-10T18:05:00+09:00" })).toEqual([BASE]);
    expect(await run({ planned: PLAN, started, changed: "2026-12-10T18:04:59+09:00" })).toEqual([BASE, BONUS]);
  });

  it("予定を開始の 10 分前に変えて幅に入れても付かない", async () => {
    expect(await run({ planned: PLAN, started: "2026-12-10T21:00:00+09:00", changed: "2026-12-10T20:50:00+09:00" })).toEqual([BASE]);
  });

  it("アプリと同じ流れで、予定を決めてすぐ開始・完了しても付かない（入浴のコインは付く）", async () => {
    const user = await newUser();
    const seen = await asUser(sql, user, async (tx) => {
      await tx`select public.set_bath_plan(((now() at time zone 'Asia/Tokyo'))::time, ${"Asia/Tokyo"})`;
      const [s] = await tx`select * from public.record_bath_start(${"Asia/Tokyo"})`;
      await tx`select * from public.record_bath_finish(${s!.id})`;
      return tx`select reason, amount from public.coin_ledger order by id`;
    });
    expect(seen.map((r) => [r.reason, r.amount])).toEqual([BASE]);
  });
});

describe("日付をまたぐ入浴（Issue #341）", () => {
  it("予定 23:30・開始 0:10 は、日付をまたいでも同じ入浴日で 40 分後と判定され、付かない", async () => {
    expect(await run({ planned: "2026-12-10T23:30:00+09:00", started: "2026-12-11T00:10:00+09:00", changed: LONG_AGO })).toEqual([BASE]);
  });

  it("予定 23:45・開始 0:10（25 分後）は付く", async () => {
    expect(await run({ planned: "2026-12-10T23:45:00+09:00", started: "2026-12-11T00:10:00+09:00", changed: LONG_AGO })).toEqual([
      BASE,
      BONUS,
    ]);
  });

  it("予定 0:10・前の晩の 23:30 に開始（早い）は、同じ入浴日なので付く", async () => {
    expect(await run({ planned: "2026-12-11T00:10:00+09:00", started: "2026-12-10T23:30:00+09:00", changed: LONG_AGO })).toEqual([
      BASE,
      BONUS,
    ]);
  });

  it("入浴日の区切り（朝 4 時）をまたぐと、幅の中でも付かない（予定 3:50・開始 4:05、予定 4:10・開始 3:50）", async () => {
    expect(await run({ planned: "2026-12-11T03:50:00+09:00", started: "2026-12-11T04:05:00+09:00", changed: LONG_AGO })).toEqual([BASE]);
    expect(await run({ planned: "2026-12-11T04:10:00+09:00", started: "2026-12-11T03:50:00+09:00", changed: LONG_AGO })).toEqual([BASE]);
  });
});

describe("1 日 1 回・冪等・同じ取引（Issue #341）", () => {
  it("同じ日の 2 件目（日付の決め方が古い記録）は、どちらも幅の中でもボーナスは 1 回だけ", async () => {
    const user = await newUser();
    const a = await openRecord(user, { planned: PLAN, started: "2026-12-10T21:00:00+09:00", changed: LONG_AGO });
    const b = await openRecord(user, {
      planned: "2026-12-11T01:00:00+09:00",
      started: "2026-12-11T01:00:00+09:00",
      changed: LONG_AGO,
      bathDate: "2026-12-11",
    });
    await finish(user, a);
    await finish(user, b);
    expect(await ledgerOf(user)).toEqual([
      { amount: COIN_REWARD_BATH_FINISH, reason: COIN_REASON_BATH_FINISH, idempotency_key: "bath_finish:2026-12-10", rec: a },
      { amount: ON_TIME, reason: COIN_REASON_ON_TIME_BONUS, idempotency_key: "on_time_bonus:2026-12-10", rec: a },
    ]);
  });

  it("同じ日の 1 件目が幅の外なら、2 件目が幅の中でも付かない（その日の入浴のコインが 1 件目に付いているため）", async () => {
    const user = await newUser();
    const a = await openRecord(user, { planned: PLAN, started: "2026-12-10T22:00:00+09:00", changed: LONG_AGO });
    const b = await openRecord(user, {
      planned: "2026-12-11T01:00:00+09:00",
      started: "2026-12-11T01:00:00+09:00",
      changed: LONG_AGO,
      bathDate: "2026-12-11",
    });
    await finish(user, a);
    await finish(user, b);
    expect(await reasonsOf(user)).toEqual([BASE]);
  });

  it("別の日はそれぞれ 1 回ずつ付く", async () => {
    const user = await newUser();
    for (const d of ["10", "11"]) {
      const id = await openRecord(user, { planned: `2026-12-${d}T21:00:00+09:00`, started: `2026-12-${d}T21:05:00+09:00`, changed: LONG_AGO });
      await finish(user, id);
    }
    expect((await ledgerOf(user)).map((r) => r.idempotency_key)).toEqual([
      "bath_finish:2026-12-10",
      "on_time_bonus:2026-12-10",
      "bath_finish:2026-12-11",
      "on_time_bonus:2026-12-11",
    ]);
  });

  it("完了を再送しても、同時に送っても、ボーナスは 1 回分", async () => {
    const user = await newUser();
    const id = await openRecord(user, { planned: PLAN, started: "2026-12-10T21:00:00+09:00", changed: LONG_AGO });
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => finish(user, id)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    await expect(finish(user, id)).rejects.toThrow(/already finished/);
    expect(await reasonsOf(user)).toEqual([BASE, BONUS]);
  });

  it("付与の関数を何度呼んでも、台帳は増えず最初の行が返る", async () => {
    const user = await newUser();
    const id = await openRecord(user, { planned: PLAN, started: "2026-12-10T21:00:00+09:00", changed: LONG_AGO });
    await finish(user, id);
    const [again] = await sql`select (public.award_bath_on_time_bonus(${user}, ${id})).*`;
    const rows = await ledgerOf(user);
    expect(rows).toHaveLength(2);
    expect({ amount: again!.amount, reason: again!.reason }).toEqual({ amount: ON_TIME, reason: COIN_REASON_ON_TIME_BONUS });
  });

  it("ボーナスの付与に失敗したら、完了も入浴のコインも巻き戻る（やり直せる）", async () => {
    const user = await newUser();
    const id = await openRecord(user, { planned: PLAN, started: "2026-12-10T21:00:00+09:00", changed: LONG_AGO });
    const [fn] = await sql`select pg_get_functiondef('public.bath_on_time_bonus_settings()'::regprocedure) as def`;
    const original = fn!.def as string;
    expect(original).toContain(", 200,");
    try {
      await sql.unsafe(original.replace(", 200,", ", 0,"));
      await expect(finish(user, id)).rejects.toThrow(/must be positive/);
    } finally {
      await sql.unsafe(original);
    }
    expect(await ledgerOf(user)).toHaveLength(0);
    const [r] = await sql`select finished_at from public.bath_records where id = ${id}`;
    expect(r!.finished_at).toBeNull();
    await finish(user, id);
    expect(await reasonsOf(user)).toEqual([BASE, BONUS]);
  });

  it("写真チェックに通った日は 1,000 + 250 + 200（時間通りボーナスに 1.25 倍はかけない）", async () => {
    const user = await newUser();
    const id = await openRecord(user, { planned: PLAN, started: "2026-12-10T21:00:00+09:00", changed: LONG_AGO });
    await commitAsUser(user, (tx) => tx`select * from public.record_bath_photo_check(${id}, ${CLASSIFIER_VERSION})`);
    await finish(user, id);
    expect(await reasonsOf(user)).toEqual([BASE, [COIN_REASON_PHOTO_BONUS, COIN_REWARD_PHOTO_BONUS], BONUS]);
  });

  it("幅の外の日も、写真チェックに通っていれば撮影ボーナスは今のまま付く", async () => {
    const user = await newUser();
    const id = await openRecord(user, { planned: PLAN, started: "2026-12-10T23:00:00+09:00", changed: LONG_AGO });
    await commitAsUser(user, (tx) => tx`select * from public.record_bath_photo_check(${id}, ${CLASSIFIER_VERSION})`);
    await finish(user, id);
    expect(await reasonsOf(user)).toEqual([BASE, [COIN_REASON_PHOTO_BONUS, COIN_REWARD_PHOTO_BONUS]]);
  });
});

describe("他人の記録（Issue #341）", () => {
  it("他人の記録を完了にできず、どちらにもコインは付かない。付与の関数も他人の記録を断る", async () => {
    const [owner, other] = [await newUser(), await newUser()];
    const id = await openRecord(owner, { planned: PLAN, started: "2026-12-10T21:00:00+09:00", changed: LONG_AGO });
    await expect(finish(other, id)).rejects.toThrow(/not found/);
    expect(await ledgerOf(owner)).toHaveLength(0);
    expect(await ledgerOf(other)).toHaveLength(0);
    await finish(owner, id);
    await expect(sql`select public.award_bath_on_time_bonus(${other}, ${id})`).rejects.toThrow(/not found/);
    expect(await ledgerOf(other)).toHaveLength(0);
    expect(await reasonsOf(owner)).toEqual([BASE, BONUS]);
  });
});

describe("予定の変更時刻の記録（Issue #341）", () => {
  it("同じ時刻・時間帯で保存し直しても変わらない。時刻か時間帯を変えたときだけ今の時刻になる", async () => {
    const user = await newUser();
    const changedAt = async () =>
      ((await sql`select plan_changed_at from public.bath_plans where user_id = ${user}`)[0]!.plan_changed_at as Date).toISOString();
    const save = (time: string, zone: string) => commitAsUser(user, (tx) => tx`select public.set_bath_plan(${time}::time, ${zone})`);
    await save("21:00", "Asia/Tokyo");
    await sql`update public.bath_plans set plan_changed_at = ${LONG_AGO} where user_id = ${user}`;
    const old = new Date(LONG_AGO).toISOString();

    await save("21:00", "Asia/Tokyo");
    expect(await changedAt()).toBe(old);
    await save("21:00:30", "Asia/Tokyo"); // 分に丸めると同じ
    expect(await changedAt()).toBe(old);
    await save("21:30", "Asia/Tokyo");
    expect(await changedAt()).not.toBe(old);

    await sql`update public.bath_plans set plan_changed_at = ${LONG_AGO} where user_id = ${user}`;
    await save("21:30", "Asia/Seoul");
    expect(await changedAt()).not.toBe(old);
  });

  it("予定を消して作り直すと、作り直した時刻になる", async () => {
    const user = await newUser();
    await commitAsUser(user, (tx) => tx`select public.set_bath_plan(${"21:00"}::time, ${"Asia/Tokyo"})`);
    await sql`update public.bath_plans set plan_changed_at = ${LONG_AGO} where user_id = ${user}`;
    await commitAsUser(user, (tx) => tx`delete from public.bath_plans where user_id = ${user}`);
    await commitAsUser(user, (tx) => tx`select public.set_bath_plan(${"21:00"}::time, ${"Asia/Tokyo"})`);
    const [r] = await sql`select plan_changed_at > now() - interval '1 minute' as fresh from public.bath_plans where user_id = ${user}`;
    expect(r!.fresh).toBe(true);
  });

  it("予定が無い開始では、記録の予定の変更時刻は null", async () => {
    const user = await newUser();
    const [row] = await asUser(sql, user, (tx) => tx`select planned_at, plan_changed_at from public.record_bath_start(${"Asia/Tokyo"})`);
    expect(row).toEqual({ planned_at: null, plan_changed_at: null });
  });
});

// 時刻を固定するテスト。使い捨てのテスト DB の中でだけ、record_bath_start の「いま」を設定値に差し替える
// （マイグレーションの関数の本文をそのまま使い、now() を読む 1 行だけを置き換える。tests/db/bath-day.test.ts と同じ方法）
describe("アプリと同じ流れ（予定の保存 → 開始 → 完了。時刻を固定。Issue #341）", () => {
  let fixed: Sql;
  let dropFixed: () => Promise<void>;
  beforeAll(async () => {
    ({ sql: fixed, drop: dropFixed } = await createTestDatabase());
    const [fn] = await fixed`select pg_get_functiondef('public.record_bath_start(text)'::regprocedure) as def`;
    const original = fn!.def as string;
    const marker = "v_now timestamptz := now();";
    expect(original).toContain(marker);
    await fixed.unsafe(original.replace(marker, "v_now timestamptz := current_setting('test.now')::timestamptz;"));
  });
  afterAll(async () => {
    await dropFixed?.();
  });

  /** 予定を保存し、その変更時刻を changedAt にしてから、at に開始して完了する。開始の記録と台帳を返す */
  async function flow(plan: string, changedAt: string, at: string) {
    const user = randomUUID();
    await fixed`insert into auth.users (id) values (${user})`;
    const inTx = <T>(fn: (tx: postgres.TransactionSql) => Promise<T>) =>
      fixed.begin(async (tx) => {
        await tx.unsafe("set local role authenticated");
        await tx`select set_config('request.jwt.claim.sub', ${user}, true)`;
        return fn(tx);
      }) as Promise<T>;
    await inTx((tx) => tx`select public.set_bath_plan(${plan}::time, ${"Asia/Tokyo"})`);
    await fixed`update public.bath_plans set plan_changed_at = ${changedAt} where user_id = ${user}`;
    const start = await inTx(async (tx) => {
      await tx`select set_config('test.now', ${at}, true)`;
      const [s] = await tx`select id, planned_at, plan_changed_at from public.record_bath_start(${"Asia/Tokyo"})`;
      return s!;
    });
    // 開始の後に予定を変えても、開始のときに写した変更時刻で判定する
    await inTx((tx) => tx`select public.set_bath_plan(${"05:00"}::time, ${"Asia/Tokyo"})`);
    await inTx((tx) => tx`select * from public.record_bath_finish(${start.id})`);
    const rows = await fixed`select reason, amount from public.coin_ledger where user_id = ${user} order by id`;
    return { start, ledger: rows.map((r) => [r.reason, r.amount]) };
  }

  it("前の日に決めた予定 21:00 に 21:20 に開始すると付き、開始の記録に予定の変更時刻が写る", async () => {
    const { start, ledger } = await flow("21:00", LONG_AGO, "2026-12-10T21:20:00+09:00");
    expect((start.planned_at as Date).toISOString()).toBe(new Date(PLAN).toISOString());
    expect((start.plan_changed_at as Date).toISOString()).toBe(new Date(LONG_AGO).toISOString());
    expect(ledger).toEqual([BASE, BONUS]);
  });

  it("予定 23:30・開始 0:10（日付をまたぐ。40 分後）は付かない", async () => {
    const { start, ledger } = await flow("23:30", LONG_AGO, "2026-12-11T00:10:00+09:00");
    expect((start.planned_at as Date).toISOString()).toBe(new Date("2026-12-10T23:30:00+09:00").toISOString());
    expect(ledger).toEqual([BASE]);
  });

  it("予定を開始の 1 時間前に変えた日は付かない", async () => {
    const { ledger } = await flow("21:00", "2026-12-10T20:20:00+09:00", "2026-12-10T21:20:00+09:00");
    expect(ledger).toEqual([BASE]);
  });
});

describe("権限と RLS（Issue #341）", () => {
  it("設定値・判定・付与の関数は、利用者（anon・authenticated）も service_role も呼べない。付与は SECURITY DEFINER で search_path を固定", async () => {
    for (const role of ["anon", "authenticated", "service_role"]) {
      const [r] = await sql`select
        has_function_privilege(${role}, 'public.bath_on_time_bonus_settings()', 'execute') as settings,
        has_function_privilege(${role}, 'public.bath_on_time_bonus_eligible(timestamptz, timestamptz, timestamptz)', 'execute') as eligible,
        has_function_privilege(${role}, 'public.award_bath_on_time_bonus(uuid, bigint)', 'execute') as award`;
      expect(r).toEqual({ settings: false, eligible: false, award: false });
    }
    await expect(asRole(sql, "authenticated", (tx) => tx`select public.award_bath_on_time_bonus(${randomUUID()}, 1)`)).rejects.toThrow(
      /permission denied/,
    );
    const [f] = await sql`select prosecdef, proconfig from pg_proc where proname = 'award_bath_on_time_bonus'`;
    expect(f).toEqual({ prosecdef: true, proconfig: ['search_path=""'] });
  });

  it("表の RLS は有効のまま", async () => {
    const rows = await sql`select c.relname, c.relrowsecurity, c.relforcerowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname in ('bath_plans', 'bath_records') order by c.relname`;
    expect(rows).toEqual([
      { relname: "bath_plans", relrowsecurity: true, relforcerowsecurity: true },
      { relname: "bath_records", relrowsecurity: true, relforcerowsecurity: true },
    ]);
  });

  it("予定の変更時刻は本人だけが読める。他人の行は見えず、anon は読めない", async () => {
    const [alice, bob] = [await newUser(), await newUser()];
    for (const u of [alice, bob]) {
      await commitAsUser(u, (tx) => tx`select public.set_bath_plan(${"21:00"}::time, ${"Asia/Tokyo"})`);
      await openRecord(u, { planned: PLAN, started: "2026-12-10T21:00:00+09:00", changed: LONG_AGO });
    }
    const seen = await asUser(sql, alice, async (tx) => ({
      plans: await tx`select user_id, plan_changed_at is not null as has from public.bath_plans`,
      records: await tx`select user_id, plan_changed_at is not null as has from public.bath_records`,
    }));
    expect(seen.plans).toEqual([{ user_id: alice, has: true }]);
    expect(seen.records).toEqual([{ user_id: alice, has: true }]);
    await expect(asRole(sql, "anon", (tx) => tx`select plan_changed_at from public.bath_plans`)).rejects.toThrow(/permission denied/);
    await expect(asRole(sql, "anon", (tx) => tx`select plan_changed_at from public.bath_records`)).rejects.toThrow(/permission denied/);
  });

  it("本人でも予定の変更時刻を直接書き換えられない（予定・記録とも）", async () => {
    const user = await newUser();
    await commitAsUser(user, (tx) => tx`select public.set_bath_plan(${"21:00"}::time, ${"Asia/Tokyo"})`);
    await openRecord(user, { planned: PLAN, started: "2026-12-10T21:00:00+09:00", changed: null });
    await expect(
      asUser(sql, user, (tx) => tx`update public.bath_plans set plan_changed_at = ${LONG_AGO} where user_id = ${user}`),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asUser(sql, user, (tx) => tx`update public.bath_records set plan_changed_at = ${LONG_AGO} where user_id = ${user}`),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asUser(
        sql,
        user,
        (tx) => tx`insert into public.bath_records (user_id, bath_date, time_zone, planned_at, started_at, plan_changed_at)
          values (${user}, ${"2026-12-01"}, ${"Asia/Tokyo"}, ${PLAN}, ${PLAN}, ${LONG_AGO})`,
      ),
    ).rejects.toThrow(/permission denied/);
  });
});

describe("既存の予定の埋め戻し（Issue #341）", () => {
  it("マイグレーションより前からある予定は、最後に保存した時刻（updated_at）で埋まる", async () => {
    const { sql: pre, drop: dropPre, applyRest } = await createTestDatabase({ stopBefore: "20261230090000_on_time_bonus.sql" });
    try {
      const user = randomUUID();
      await pre`insert into auth.users (id) values (${user})`;
      await pre`insert into public.bath_plans (user_id, planned_time, time_zone, created_at, updated_at)
        values (${user}, ${"21:00"}, ${"Asia/Tokyo"}, ${"2026-12-01T12:00:00+09:00"}, ${"2026-12-05T12:00:00+09:00"})`;
      await applyRest();
      const [r] = await pre`select plan_changed_at from public.bath_plans where user_id = ${user}`;
      expect((r!.plan_changed_at as Date).toISOString()).toBe(new Date("2026-12-05T12:00:00+09:00").toISOString());
    } finally {
      await dropPre();
    }
  });
});
