// プレイヤーレベル（上がる速さとごほうびは #318・D-316-1）と、家具に必要なレベル（#309）の DB 側の検証
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import {
  PLAYER_BATH_EXP,
  PLAYER_EARLY_EXP_PER_LEVEL,
  PLAYER_EARLY_MAX_LEVEL,
  PLAYER_EXP_PER_LEVEL,
  playerLevelReward,
  playerLevelState,
} from "@/lib/game/player";
import { asRole, asUser, createTestDatabase, type Sql } from "./helpers";

const MIGRATION = "20261229090000_player_level.sql";
const REWARD_MIGRATION = "20261229120000_player_level_reward.sql";

let sql: Sql;
let drop: () => Promise<void>;

beforeAll(async () => {
  ({ sql, drop } = await createTestDatabase());
});
afterAll(async () => {
  await drop?.();
});

async function newUser(db: Sql = sql): Promise<string> {
  const id = randomUUID();
  await db`insert into auth.users (id) values (${id})`;
  return id;
}

/** 本人として実行し、確定する */
async function commitAsUser<T>(userId: string, fn: (tx: postgres.TransactionSql) => Promise<T>, db: Sql = sql): Promise<T> {
  return (await db.begin(async (tx) => {
    await tx.unsafe("set local role authenticated");
    await tx`select set_config('request.jwt.claim.sub', ${userId}, true)`;
    return fn(tx);
  })) as T;
}

const finish = (userId: string, recordId: string, db: Sql = sql) =>
  commitAsUser(userId, (tx) => tx`select public.record_bath_finish(${recordId})`, db);
const level = async (userId: string, db: Sql = sql) => (await asUser(db, userId, (tx) => tx`select * from public.my_player_level()`))[0]!;
const ledger = (userId: string, db: Sql = sql) =>
  db`select amount, reason, idempotency_key from public.player_exp_ledger where user_id = ${userId} order by id`;
const addExp = (userId: string, amount: number) =>
  sql`insert into public.player_exp_ledger (user_id, amount, reason, idempotency_key) values (${userId}, ${amount}, 'test', ${randomUUID()})`;

/** bathDate は、bath_day を入れる前の行（同じ日に 2 件）を再現するときに変える */
async function openRecord(
  userId: string,
  startedAt: string,
  opts: { bathDate?: string; plannedAt?: string; finishedAt?: string } = {},
  db: Sql = sql,
): Promise<string> {
  const [row] = await db`
    insert into public.bath_records (user_id, bath_date, time_zone, planned_at, started_at, finished_at)
    values (${userId}, coalesce(${opts.bathDate ?? null}::date, public.bath_day(${startedAt}::timestamptz)), 'Asia/Tokyo',
            ${opts.plannedAt ?? null}, ${startedAt}, ${opts.finishedAt ?? null})
    returning id`;
  return String(row!.id);
}

describe("設定とレベルの計算", () => {
  it("DB の設定と、表示用の写し（player.ts）が一致する", async () => {
    expect([...(await sql`select * from public.player_level_settings()`)]).toEqual([
      {
        bath_exp: PLAYER_BATH_EXP,
        early_exp_per_level: PLAYER_EARLY_EXP_PER_LEVEL,
        early_max_level: PLAYER_EARLY_MAX_LEVEL,
        exp_per_level: PLAYER_EXP_PER_LEVEL,
      },
    ]);
    const rewards = await sql`select n, r.coins, r.yunohana from generate_series(2, 60) n, public.player_level_reward(n) r order by n`;
    expect([...rewards]).toEqual(Array.from({ length: 59 }, (_, i) => ({ n: i + 2, ...playerLevelReward(i + 2) })));
  });

  it("登録した直後は Lv1・経験値 0。5 までは 100 ごと、先は 300 ごとに上がり、写しの計算と同じ", async () => {
    const user = await newUser();
    expect(await level(user)).toEqual({ level: 1, exp: 0, exp_to_next: 100 });
    let total = 0;
    for (const amount of [99, 1, 299, 1, 299, 1, 1199, 1, 4500, 60_000]) {
      await addExp(user, amount);
      total += amount;
      const { level: lv, expToNext } = playerLevelState(total);
      expect(await level(user)).toEqual({ level: lv, exp: total, exp_to_next: expToNext });
    }
  });
});

describe("入浴の完了", () => {
  it("完了で 100 付く。開始だけでは付かない。はじめの 1 回で Lv2、4 日で Lv5 になる", async () => {
    const user = await newUser();
    const rec = await openRecord(user, "2026-12-01T12:00:00Z");
    expect((await level(user)).exp).toBe(0);
    await finish(user, rec);
    expect(await level(user)).toEqual({ level: 2, exp: 100, exp_to_next: 100 });
    for (const d of ["02", "03", "04"]) await finish(user, await openRecord(user, `2026-12-${d}T12:00:00Z`));
    expect(await level(user)).toEqual({ level: 5, exp: 400, exp_to_next: 300 });
  });

  it("1 日 1 回分まで: 再送・同時の完了・同じ日の 2 件でも 100", async () => {
    const user = await newUser();
    const a = await openRecord(user, "2026-12-10T12:00:00Z", { bathDate: "2026-12-10" });
    const b = await openRecord(user, "2026-12-10T13:00:00Z", { bathDate: "2026-12-11" });
    const results = await Promise.allSettled([a, a, b, b].map((id) => finish(user, id)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    expect([...(await ledger(user))]).toEqual([{ amount: 100, reason: "bath_finish", idempotency_key: "bath_finish:2026-12-10" }]);
  });

  it("別の日の 2 件を同時に完了すると、2 回分が欠けずに付く", async () => {
    const user = await newUser();
    const pair = [await openRecord(user, "2026-12-10T12:00:00Z"), await openRecord(user, "2026-12-11T12:00:00Z")];
    await Promise.all(pair.map((id) => finish(user, id)));
    expect((await level(user)).exp).toBe(200);
  });

  it("1 日の区切りは朝 4 時: 3:59 と 4:00 の開始は別の日", async () => {
    const user = await newUser();
    await finish(user, await openRecord(user, "2026-12-10T03:59:59+09:00"));
    await finish(user, await openRecord(user, "2026-12-10T04:00:00+09:00"));
    expect((await ledger(user)).map((r) => r.idempotency_key)).toEqual(["bath_finish:2026-12-09", "bath_finish:2026-12-10"]);
  });

  it.each([
    ["5 時間遅れ", "2026-12-10T12:00:00Z", "2026-12-10T07:00:00Z", null],
    ["1 時間早い", "2026-12-10T12:00:00Z", "2026-12-10T13:00:00Z", "failed"],
    ["とても長い入浴・写真あり", "2026-10-01T12:00:00Z", undefined, "passed"],
  ])("予定との差・入浴の長さ・写真で変わらない: %s", async (_name, startedAt, plannedAt, photo) => {
    const user = await newUser();
    const rec = await openRecord(user, startedAt, { plannedAt });
    if (photo) await sql`update public.bath_records set photo_check_result = ${photo}, photo_checked_at = now() where id = ${rec}`;
    await finish(user, rec);
    expect((await level(user)).exp).toBe(100);
  });

  it("記録が消えても、レベルは下がらない。マイナスの行は DB が拒否する", async () => {
    const user = await newUser();
    for (const d of ["01", "02", "03"]) await finish(user, await openRecord(user, `2026-12-${d}T12:00:00Z`));
    await sql`delete from public.bath_records where user_id = ${user}`;
    expect((await level(user)).level).toBe(4);
    await expect(addExp(user, -1)).rejects.toThrow(/check constraint/);
  });

  it("経験値を書けなければ、完了もコインも残らず、やり直せる", async () => {
    const user = await newUser();
    const rec = await openRecord(user, "2026-12-10T12:00:00Z");
    await sql.unsafe(`create function public.test_write_failure() returns trigger language plpgsql as $$ begin raise exception 'write unavailable'; end $$;
      create trigger test_write_failure before insert on public.player_exp_ledger for each row execute function public.test_write_failure();`);
    try {
      await expect(finish(user, rec)).rejects.toThrow(/write unavailable/);
    } finally {
      await sql.unsafe(`drop trigger test_write_failure on public.player_exp_ledger; drop function public.test_write_failure();`);
    }
    expect(await sql`select finished_at from public.bath_records where id = ${rec}`).toEqual([{ finished_at: null }]);
    expect(await sql`select public.coin_balance(${user})::int as n`).toEqual([{ n: 0 }]);
    await finish(user, rec);
    expect((await level(user)).exp).toBe(100);
    expect(await sql`select public.coin_balance(${user})::int as n`).toEqual([{ n: 1000 }]);
  });
});

const rewards = (userId: string, db: Sql = sql) =>
  db`select level, coins, yunohana, bath_record_id::text as rec from public.player_level_rewards where user_id = ${userId} order by level`;
/** ごほうびで増えるもの（台帳の行と、残高） */
const gained = async (userId: string) => ({
  coins: [
    ...(await sql`select amount, idempotency_key, bath_record_id from public.coin_ledger where user_id = ${userId} and reason = 'level_reward' order by id`),
  ],
  materialRows: (await sql`select 1 from public.material_ledger where user_id = ${userId} and reason = 'level_reward'`).length,
  yunohana: (await sql`select quantity from public.user_materials where user_id = ${userId} and material_id = 'yunohana'`)[0]?.quantity ?? 0,
  total: (await sql`select public.coin_balance(${userId})::int as n`)[0]!.n as number,
});
const finishDay = async (userId: string, day: number) => {
  const rec = await openRecord(userId, `2026-12-${String(day).padStart(2, "0")}T12:00:00Z`);
  await finish(userId, rec);
  return rec;
};
const coinRow = (n: number) => ({ amount: 1000, idempotency_key: `level_reward:${n}`, bath_record_id: null });

describe("レベルが上がったときのごほうび", () => {
  it("入浴の完了で自動に渡る: 毎回は湯の花 3 個。レベル 5 はコイン 1,000 と湯の花 10 個（入浴のコインの 1 日の上限とは別）", async () => {
    const user = await newUser();
    const first = await finishDay(user, 1);
    expect([...(await rewards(user))]).toEqual([{ level: 2, coins: 0, yunohana: 3, rec: first }]);
    expect(await gained(user)).toEqual({ coins: [], materialRows: 1, yunohana: 3, total: 1000 });
    await finishDay(user, 2);
    await finishDay(user, 3);
    const fourth = await finishDay(user, 4);
    expect((await rewards(user)).at(-1)).toEqual({ level: 5, coins: 1000, yunohana: 10, rec: fourth });
    // 合計には、月のスタンプの 3 回目の 500【仮】（#342）も入る
    expect(await gained(user)).toEqual({ coins: [coinRow(5)], materialRows: 4, yunohana: 19, total: 5500 });
    await finishDay(user, 5); // 500 はレベル 5 のまま（5 回目なので、月のスタンプの 1,000【仮】が付く）
    expect(await gained(user)).toEqual({ coins: [coinRow(5)], materialRows: 4, yunohana: 19, total: 7500 });
  });

  it("一度に何レベルも上がると、レベルごとに 1 回ずつ渡る", async () => {
    const user = await newUser();
    await addExp(user, 1800);
    const rec = await finishDay(user, 1); // 1,900 = Lv10
    expect((await rewards(user)).map((r) => [r.level, r.rec])).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => [n, rec]));
    expect(await gained(user)).toEqual({ coins: [coinRow(5), coinRow(10)], materialRows: 9, yunohana: 7 * 3 + 2 * 10, total: 3000 });
  });

  it("再送・同時の完了・同じ日の 2 件でも、1 つのレベルにつき 1 回だけ", async () => {
    const user = await newUser();
    await addExp(user, 300); // Lv4。次の入浴で Lv5
    const a = await openRecord(user, "2026-12-10T12:00:00Z", { bathDate: "2026-12-10" });
    const b = await openRecord(user, "2026-12-10T13:00:00Z", { bathDate: "2026-12-11" });
    await Promise.allSettled([a, a, b, b].map((id) => finish(user, id)));
    expect(await gained(user)).toEqual({ coins: [coinRow(5)], materialRows: 4, yunohana: 19, total: 2000 });
  });

  it("渡す処理が同時に動いても、二重に渡らない", async () => {
    const user = await newUser();
    await addExp(user, 400);
    await Promise.all(Array.from({ length: 4 }, () => sql`select public.grant_player_level_rewards(${user})`));
    expect(await gained(user)).toEqual({ coins: [coinRow(5)], materialRows: 4, yunohana: 19, total: 1000 });
  });

  it.each(["coin_ledger", "material_ledger", "player_level_rewards"])(
    "%s に書けなければ、完了もごほうびも残らず、やり直せる",
    async (table) => {
      const user = await newUser();
      await addExp(user, 300);
      const rec = await openRecord(user, "2026-12-10T12:00:00Z");
      const when = table === "player_level_rewards" ? "" : "when (new.reason = 'level_reward')";
      await sql.unsafe(`create function public.test_write_failure() returns trigger language plpgsql as $$ begin raise exception 'write unavailable'; end $$;
        create trigger test_write_failure before insert on public.${table} for each row ${when} execute function public.test_write_failure();`);
      try {
        await expect(finish(user, rec)).rejects.toThrow(/write unavailable/);
      } finally {
        await sql.unsafe(`drop trigger test_write_failure on public.${table}; drop function public.test_write_failure();`);
      }
      expect(await sql`select finished_at from public.bath_records where id = ${rec}`).toEqual([{ finished_at: null }]);
      expect(await rewards(user)).toHaveLength(0);
      expect(await gained(user)).toEqual({ coins: [], materialRows: 0, yunohana: 0, total: 0 });
      await finish(user, rec);
      expect(await gained(user)).toEqual({ coins: [coinRow(5)], materialRows: 4, yunohana: 19, total: 2000 });
    },
  );

  it("台帳は RLS が有効・強制で、本人だけが読める。利用者・anon は書けず、渡す関数も呼べない", async () => {
    const [owner, other] = [await newUser(), await newUser()];
    await finishDay(owner, 1);
    expect(await sql`select relrowsecurity and relforcerowsecurity as ok from pg_class where oid = 'public.player_level_rewards'::regclass`).toEqual([{ ok: true }]);
    const read = (tx: postgres.TransactionSql) => tx`select 1 from public.player_level_rewards`;
    expect(await asUser(sql, owner, read)).toHaveLength(1);
    expect(await asUser(sql, other, read)).toHaveLength(0);
    expect(await asUser(sql, null, read)).toHaveLength(0);
    await expect(asRole(sql, "anon", read)).rejects.toThrow(/permission denied/);
    const attempts: ((tx: postgres.TransactionSql) => Promise<unknown>)[] = [
      (tx) => tx`insert into public.player_level_rewards (user_id, level, coins, yunohana, material_ledger_id) values (${owner}, 3, 0, 3, 1)`,
      (tx) => tx`update public.player_level_rewards set yunohana = 99`,
      (tx) => tx`delete from public.player_level_rewards`,
      (tx) => tx`select public.grant_player_level_rewards(${owner})`,
      (tx) => tx`select public.player_level_reward(5)`,
    ];
    for (const attempt of attempts) {
      await expect(asUser(sql, owner, attempt)).rejects.toThrow(/permission denied/);
      await expect(asRole(sql, "anon", attempt)).rejects.toThrow(/permission denied/);
    }
  });

  it("アカウントを消すと、ごほうびの記録も消える", async () => {
    const user = await newUser();
    await addExp(user, 300);
    await finishDay(user, 1); // Lv5（コインの行もある）
    await sql`delete from auth.users where id = ${user}`;
    expect(await rewards(user)).toHaveLength(0);
  });

  it("速さを変える前（300 ごと）から居る人にも、新しい速さで上がった分が渡る", async () => {
    const db = await createTestDatabase({ stopBefore: REWARD_MIGRATION });
    try {
      const user = await newUser(db.sql);
      for (let day = 1; day <= 4; day++) await finish(user, await openRecord(user, `2026-11-0${day}T12:00:00Z`, {}, db.sql), db.sql);
      expect(await level(user, db.sql)).toMatchObject({ level: 2, exp: 400 });
      await db.applyRest();
      expect(await level(user, db.sql)).toEqual({ level: 5, exp: 400, exp_to_next: 300 });
      expect((await rewards(user, db.sql)).map((r) => [r.level, r.coins, r.yunohana, r.rec])).toEqual([
        [2, 0, 3, null],
        [3, 0, 3, null],
        [4, 0, 3, null],
        [5, 1000, 10, null],
      ]);
      expect(await db.sql`select public.coin_balance(${user})::int as n`).toEqual([{ n: 5000 }]);
    } finally {
      await db.drop();
    }
  });
});

describe("家具に必要なレベル", () => {
  const add = async (grade: string, price: number | null) => {
    const id = `furniture_tansu_${grade}`;
    await sql`insert into public.items (id, kind, name, rarity_tier) values (${id}, 'furniture', ${id}, 1)`;
    await sql`insert into public.furniture_items (item_id, kind, grade, limited_price, on_sale) values (${id}, 'tansu', ${grade}, ${price}, true)`;
    return id;
  };
  const buy = (userId: string, itemId: string) => commitAsUser(userId, (tx) => tx`select public.purchase_furniture(${itemId}, ${randomUUID()})`);

  it("竹は Lv5・松は Lv15 から。足りなければ拒否して何も減らない。梅と限定は Lv1 で買え、一覧に必要なレベルが出る", async () => {
    const [take, matsu, limited] = [await add("take", null), await add("matsu", null), await add("limited", 2000)];
    const user = await newUser();
    await sql`select public.award_coins(${user}, 50000, 'test', 'fund')`;
    const shown = await asUser(sql, user, (tx) => tx`select grade, required_player_level as lv from public.furniture_catalog where kind in ('tansu', 'placeholder') group by 1, 2`);
    expect(Object.fromEntries(shown.map((r) => [String(r.grade), r.lv]))).toEqual({ ume: 1, take: 5, matsu: 15, limited: 1, null: 1 });
    const counts = async () => (await sql`select public.coin_balance(${user})::int as coins, (select count(*)::int from public.user_items where user_id = ${user}) as items`)[0];

    await buy(user, "furniture_tansu_ume");
    await buy(user, limited);
    await addExp(user, 399); // Lv4
    let before = await counts();
    await expect(buy(user, take)).rejects.toThrow(/^player level too low$/);
    expect(await counts()).toEqual(before);
    await addExp(user, 1); // Lv5
    await buy(user, take);
    await addExp(user, 2999); // Lv14（合計 3,399）
    before = await counts();
    await expect(buy(user, matsu)).rejects.toThrow(/^player level too low$/);
    expect(await counts()).toEqual(before);
    await addExp(user, 1); // Lv15
    await buy(user, matsu);
    await expect(sql`update public.furniture_grades set required_player_level = 2 where grade = 'limited'`).rejects.toThrow(/check constraint/);
  });
});

describe("権限", () => {
  it("履歴は RLS が有効・強制で、本人だけが読める。利用者・anon は書けない", async () => {
    const [owner, other] = [await newUser(), await newUser()];
    await addExp(owner, 100);
    expect(await sql`select relrowsecurity and relforcerowsecurity as ok from pg_class where oid = 'public.player_exp_ledger'::regclass`).toEqual([{ ok: true }]);
    const read = (tx: postgres.TransactionSql) => tx`select 1 from public.player_exp_ledger`;
    expect(await asUser(sql, owner, read)).toHaveLength(1);
    expect(await asUser(sql, other, read)).toHaveLength(0);
    expect(await asUser(sql, null, read)).toHaveLength(0);
    const attempts: ((tx: postgres.TransactionSql) => Promise<unknown>)[] = [
      (tx) => tx`insert into public.player_exp_ledger (user_id, amount, reason, idempotency_key) values (${owner}, 9999, 'x', 'x')`,
      (tx) => tx`update public.player_exp_ledger set amount = 9999`,
      (tx) => tx`delete from public.player_exp_ledger`,
      (tx) => tx`update public.furniture_grades set required_player_level = 1`,
      (tx) => tx`select public.sync_player_bath_exp(${owner})`,
      (tx) => tx`select public.player_level_state(${owner})`,
      (tx) => tx`select public.player_level_settings()`,
    ];
    for (const attempt of attempts) {
      await expect(asUser(sql, owner, attempt)).rejects.toThrow(/permission denied/);
      await expect(asRole(sql, "anon", attempt)).rejects.toThrow(/permission denied/);
    }
    await expect(asRole(sql, "anon", read)).rejects.toThrow(/permission denied/);
    await expect(asRole(sql, "anon", (tx) => tx`select public.my_player_level()`)).rejects.toThrow(/permission denied/);
    expect(await level(other)).toMatchObject({ level: 1, exp: 0 });
  });

  it("アカウントを消すと、履歴も消える", async () => {
    const user = await newUser();
    await addExp(user, 100);
    await sql`delete from auth.users where id = ${user}`;
    expect(await ledger(user)).toHaveLength(0);
  });
});

describe("適用前からの利用者", () => {
  it("これまでに完了した入浴の日の分が付く（同じ日は 1 回・未完了は 0）。コインとお湯わらしの経験値は増えず、適用後の入浴は続きから数える。レベルのごほうびは、過去の分も渡る", async () => {
    const db = await createTestDatabase({ stopBefore: MIGRATION });
    try {
      await db.sql.unsafe("alter default privileges in schema public grant all on tables to anon, authenticated; alter default privileges in schema public grant execute on functions to anon, authenticated;");
      const [user, none] = [await newUser(db.sql), await newUser(db.sql)];
      for (let day = 1; day <= 12; day++) {
        const at = `2026-11-${String(day).padStart(2, "0")}T12:00:00Z`;
        await openRecord(user, at, { finishedAt: at }, db.sql);
      }
      await openRecord(user, "2026-11-12T13:00:00Z", { bathDate: "2026-11-13", finishedAt: "2026-11-12T14:00:00Z" }, db.sql); // 同じ日の 2 件目
      await openRecord(user, "2026-11-20T12:00:00Z", {}, db.sql); // 開始だけ
      await db.applyRest();
      expect(await level(user, db.sql)).toEqual({ level: 7, exp: 1200, exp_to_next: 100 });
      expect(await level(none, db.sql)).toEqual({ level: 1, exp: 0, exp_to_next: 100 });
      expect([...(await db.sql`select user_id, amount, reason from public.coin_ledger`)]).toEqual([
        { user_id: user, amount: 1000, reason: "level_reward" },
      ]);
      expect((await rewards(user, db.sql)).map((r) => [r.level, r.coins, r.yunohana, r.rec])).toEqual(
        [2, 3, 4, 5, 6, 7].map((n) => [n, n === 5 ? 1000 : 0, n === 5 ? 10 : 3, null]),
      );
      expect(await rewards(none, db.sql)).toHaveLength(0);
      expect(await db.sql`select 1 from public.user_pets where exp > 0`).toHaveLength(0);
      const after = await openRecord(user, "2026-12-10T12:00:00Z", {}, db.sql);
      await finish(user, after, db.sql);
      expect(await level(user, db.sql)).toMatchObject({ level: 8, exp: 1300 });
      expect((await rewards(user, db.sql)).at(-1)).toMatchObject({ level: 8, coins: 0, yunohana: 3, rec: after });

      // Supabase の既定の権限（新しい表・関数を anon・利用者に全部許す）があっても、マイグレーションが外す（#309 の表・関数すべて）
      const tables = ["player_exp_ledger", "materials", "material_shop_items", "material_ledger", "user_materials", "material_purchases", "pet_milestones", "pet_milestone_materials", "player_level_rewards"];
      for (const name of tables) {
        const grants = await db.sql`select r.role, p.priv from unnest(array['anon', 'authenticated']) as r (role),
            unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) as p (priv)
          where has_table_privilege(r.role, ${"public." + name}, p.priv)`;
        expect([name, ...grants]).toEqual([name, { role: "authenticated", priv: "select" }]);
      }
      const fns = await db.sql`select proname, proconfig, has_function_privilege('authenticated', oid, 'execute') as by_user,
          has_function_privilege('anon', oid, 'execute') as by_anon
        from pg_proc where pronamespace = 'public'::regnamespace and proname = any (${[
          "player_level_settings", "sync_player_bath_exp", "player_level_state", "my_player_level", "purchase_furniture",
          "apply_material_ledger", "material_shop_at", "my_material_shop", "purchase_material_at", "purchase_material",
          "pet_growth_settings", "pet_total_exp_for", "pet_level_for", "break_pet_milestone",
          "player_level_reward", "grant_player_level_rewards",
        ]}) order by proname`;
      expect(fns).toHaveLength(16); // 節目を受け取らない前の break_pet_milestone は残っていない
      expect(fns.filter((f) => f.by_user).map((f) => f.proname)).toEqual([
        "break_pet_milestone", "my_material_shop", "my_player_level", "purchase_furniture", "purchase_material",
      ]);
      expect(fns.some((f) => f.by_anon)).toBe(false);
      expect(fns.every((f) => f.proconfig?.[0] === 'search_path=""')).toBe(true);
    } finally {
      await db.drop();
    }
  });
});
