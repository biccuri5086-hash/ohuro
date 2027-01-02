// お湯わらしの強化 1 回目（Issue #288。D-286-1・D-286-3・D-263-3）の DB 側の検証。
// ゆのすけの受け取り・編成・入浴の経験値・レベルと節目・凸・権限・巻き戻し・埋め戻し
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import {
  PET_BATH_EXP,
  PET_EXP_BAND_LEVELS,
  PET_EXP_BAND_STEP,
  PET_EXP_PER_LEVEL,
  PET_LEVEL_CAP,
  PET_MILESTONE_STEP,
  PET_PARTY_SIZE,
  STARTER_PET_ID,
  YUNOSUKE_AWAKENING_BATHS,
  petLevelFor,
} from "@/lib/game/growth";
import { awardBathFinishCoins, getCoinBalance } from "@/server/game/coins";
import { asRole, asUser, createTestDatabase, setAffectionStage, type Sql } from "./helpers";

const MIGRATION = "20261227120000_pet_growth.sql";
const YUNO = STARTER_PET_ID;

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

/** 本人として実行し、確定する（asUser は巻き戻すため、同時実行・再送の確認にはこちらを使う） */
async function commitAsUser<T>(userId: string, fn: (tx: postgres.TransactionSql) => Promise<T>, db: Sql = sql): Promise<T> {
  return (await db.begin(async (tx) => {
    await tx.unsafe("set local role authenticated");
    await tx`select set_config('request.jwt.claim.sub', ${userId}, true)`;
    return fn(tx);
  })) as T;
}

const finish = (userId: string, recordId: string, db: Sql = sql) =>
  commitAsUser(userId, async (tx) => (await tx`select * from public.record_bath_finish(${recordId})`)[0]!, db);
// 節目のコインと素材・Lv10 から先は tests/db/pet-milestones.test.ts（Issue #309）。ここでは素材の要らない Lv5 を使う
const breakMilestone = (userId: string, itemId = YUNO, milestone = 5) =>
  commitAsUser(userId, async (tx) => (await tx`select * from public.break_pet_milestone(${itemId}, ${milestone})`)[0]!);
const setParty = (userId: string, ids: (string | null)[]) =>
  commitAsUser(userId, async (tx) => (await tx`select public.set_pet_party(${ids as string[]}::text[]) as party`)[0]!.party as string[]);
const myParty = (userId: string) => asUser(sql, userId, async (tx) => (await tx`select public.my_pet_party() as party`)[0]!.party as string[]);

const grant = (userId: string, itemId: string, db: Sql = sql) => db`select public.grant_item(${userId}, ${itemId}, ${"grant"})`;
const fund = (userId: string, amount: number) => sql`select public.award_coins(${userId}, ${amount}, ${"test"}, ${randomUUID()})`;

/** 開始時刻を決めて入浴の記録を作る（管理者の接続）。bathDate は bath_day を入れる前の行を再現するときに変える */
async function openRecord(
  userId: string,
  startedAt: string,
  opts: { bathDate?: string; plannedAt?: string; finishedAt?: string } = {},
  db: Sql = sql,
): Promise<string> {
  const [row] = await db<{ id: string }[]>`
    insert into public.bath_records (user_id, bath_date, time_zone, planned_at, started_at, finished_at)
    values (${userId}, coalesce(${opts.bathDate ?? null}::date, public.bath_day(${startedAt}::timestamptz)), ${"Asia/Tokyo"},
            ${opts.plannedAt ?? null}, ${startedAt}, ${opts.finishedAt ?? null})
    returning id`;
  return String(row!.id);
}

/** 完了済みの入浴を、別々の日に n 日分作る（関数を通さない。機能の前の記録の再現） */
const finishedDays = (userId: string, n: number, db: Sql = sql) =>
  db`insert into public.bath_records (user_id, bath_date, time_zone, started_at, finished_at)
     select ${userId}, public.bath_day(t), 'Asia/Tokyo', t, t + interval '20 minutes'
     from (select timestamptz '2026-01-01 12:00:00Z' + make_interval(days => g) as t from generate_series(0, ${n - 1}::int) g) d`;

/** 経験値・節目・レベルを、つじつまの合う状態にそろえる（管理者の接続） */
const setExp = (userId: string, exp: number, cleared = 0, itemId = YUNO) =>
  sql`update public.user_pets set exp = ${exp}, milestone_cleared = ${cleared}, level = public.pet_level_for(${exp}, ${cleared})
      where user_id = ${userId} and item_id = ${itemId}`;

const pet = async (userId: string, itemId = YUNO, db: Sql = sql) =>
  (await db`select exp, level, milestone_cleared, awakening from public.user_pets where user_id = ${userId} and item_id = ${itemId}`)[0];
const expOf = async (userId: string) =>
  Object.fromEntries((await sql`select item_id, exp from public.user_pets where user_id = ${userId}`).map((r) => [r.item_id, r.exp]));
const expLedger = (userId: string) =>
  sql`select amount, item_ids, reason, idempotency_key, bath_record_id::text as bath_record_id
      from public.pet_exp_ledger where user_id = ${userId} order by id`;
const yunosukeCount = async (userId: string, db: Sql = sql) =>
  (await db`select 1 from public.user_items where user_id = ${userId} and item_id = ${YUNO}`).length;

/** 使い捨てのテスト DB の中でだけ、指定した表への書き込みを失敗させて実行する */
async function withFailingWrites(table: string, event: "insert" | "update", fn: () => Promise<void>) {
  await sql.unsafe(`
    create function public.test_write_failure() returns trigger language plpgsql as $$ begin raise exception 'write unavailable'; end $$;
    create trigger test_write_failure before ${event} on public.${table} for each row execute function public.test_write_failure();`);
  try {
    await fn();
  } finally {
    await sql.unsafe(`drop trigger test_write_failure on public.${table}; drop function public.test_write_failure();`);
  }
}

describe("設定値の一致", () => {
  it("DB の設定（pet_growth_settings）と、表示用の写し（growth.ts）が一致する", async () => {
    expect(await sql`select * from public.pet_growth_settings()`).toEqual([
      {
        bath_exp: PET_BATH_EXP,
        exp_per_level: PET_EXP_PER_LEVEL,
        exp_band_levels: PET_EXP_BAND_LEVELS,
        exp_band_step: PET_EXP_BAND_STEP,
        milestone_step: PET_MILESTONE_STEP,
        level_cap: PET_LEVEL_CAP,
        party_size: PET_PARTY_SIZE,
        awakening_baths: [...YUNOSUKE_AWAKENING_BATHS],
      },
    ]);
  });

  it("レベルの計算が DB（pet_level_for）と写し（petLevelFor）で同じ。Lv5・Lv10 で止まる", async () => {
    const rows = await sql`
      select e as exp, c as cleared, public.pet_level_for(e, c) as level
      from generate_series(0, 600) e, unnest(array[0, 5]) c`;
    for (const r of rows) expect([r.exp, r.cleared, r.level]).toEqual([r.exp, r.cleared, petLevelFor(r.exp, r.cleared)]);
    const at = (exp: number, cleared: number) => rows.find((r) => r.exp === exp && r.cleared === cleared)!.level;
    expect([at(49, 0), at(50, 0), at(199, 0), at(200, 0), at(600, 0)]).toEqual([1, 2, 4, 5, 5]);
    expect([at(249, 5), at(250, 5), at(449, 5), at(450, 5), at(600, 5)]).toEqual([5, 6, 9, 10, 10]);
  });
});

describe("ゆのすけの受け取り", () => {
  it("新しく登録した人は、プロフィールと一緒に、ゆのすけを Lv1・経験値 0 で 1 体受け取り、本人が読める", async () => {
    const user = await newUser();
    expect(await sql`select 1 from public.profiles where user_id = ${user}`).toHaveLength(1);
    const seen = await asUser(sql, user, async (tx) => ({
      items: await tx`select item_id, source from public.user_items`,
      pets: await tx`select item_id, exp, level, milestone_cleared, awakening from public.user_pets`,
    }));
    expect(seen.items).toEqual([{ item_id: YUNO, source: "starter" }]);
    expect(seen.pets).toEqual([{ item_id: YUNO, exp: 0, level: 1, milestone_cleared: 0, awakening: 0 }]);
  });

  it("もう一度・同時に渡しても 1 体のまま。育成の状態も戻らない", async () => {
    const user = await newUser();
    await setExp(user, 120);
    await Promise.all(Array.from({ length: 4 }, () => sql`select public.grant_starter_pet(${user})`));
    expect(await yunosukeCount(user)).toBe(1);
    expect((await pet(user))!.exp).toBe(120);
  });

  it("まだ持っていない人に同時に渡しても 1 体", async () => {
    const user = await newUser();
    await sql`delete from public.user_pets where user_id = ${user}`;
    await sql`delete from public.user_items where user_id = ${user}`;
    await Promise.all(Array.from({ length: 4 }, () => sql`select public.grant_starter_pet(${user})`));
    expect(await yunosukeCount(user)).toBe(1);
    expect(await pet(user)).toMatchObject({ exp: 0, level: 1 });
  });

  it("2 体目は、ほかの付与の経路（grant_item・直接の書き込み）でも DB の制約が拒否する", async () => {
    const user = await newUser();
    await expect(grant(user, YUNO)).rejects.toThrow(/user_items_one_yunosuke_uidx/);
    await expect(sql`insert into public.user_items (user_id, item_id, source) values (${user}, ${YUNO}, ${"grant"})`).rejects.toThrow(
      /user_items_one_yunosuke_uidx/,
    );
    expect(await yunosukeCount(user)).toBe(1);
  });

  it("ゆのすけはガチャの排出の表に入っていない", async () => {
    expect(await sql`select 1 from public.gacha_pool where item_id = ${YUNO}`).toHaveLength(0);
  });
});

describe("お湯わらしごとの育成の状態", () => {
  it("grant_item でお湯わらしを得ると状態の行ができる。2 体目では状態を変えない。衣装・家具では作らない", async () => {
    const user = await newUser();
    await grant(user, "pet_01");
    await setExp(user, 70, 0, "pet_01");
    await grant(user, "pet_01");
    await grant(user, "costume_01");
    await grant(user, "furniture_01");
    expect(await expOf(user)).toEqual({ [YUNO]: 0, pet_01: 70 });
    expect(await pet(user, "pet_01")).toEqual({ exp: 70, level: 2, milestone_cleared: 0, awakening: 0 });
  });

  it("全員共通のレベル（pet_levels）は、入浴・節目で変わらない", async () => {
    const user = await newUser();
    await sql`select public.ensure_pet_level(${user})`;
    await setExp(user, 200);
    await fund(user, 500);
    await finish(user, await openRecord(user, "2026-12-10T12:00:00Z"));
    await breakMilestone(user);
    expect(await sql`select level from public.pet_levels where user_id = ${user}`).toEqual([{ level: 1 }]);
  });

  it("アカウントを消すと、状態・編成・経験値の履歴も消える", async () => {
    const user = await newUser();
    await grant(user, "pet_01");
    await setParty(user, ["pet_01", YUNO]);
    await finish(user, await openRecord(user, "2026-12-10T12:00:00Z"));
    await sql`delete from auth.users where id = ${user}`;
    for (const table of ["user_pets", "user_pet_party", "pet_exp_ledger", "user_items"]) {
      expect(await sql`select 1 from ${sql("public." + table)} where user_id = ${user}`).toHaveLength(0);
    }
  });
});

describe("編成（最大 3 体）", () => {
  it("選んでいない人は、持っている子が受け取り順に最大 3 体入る。最初はゆのすけだけ", async () => {
    const user = await newUser();
    expect(await myParty(user)).toEqual([YUNO]);
    for (const id of ["pet_03", "pet_01", "pet_02"]) await grant(user, id);
    expect(await myParty(user)).toEqual([YUNO, "pet_03", "pet_01"]);
    expect(await sql`select 1 from public.user_pet_party where user_id = ${user}`).toHaveLength(0);
  });

  it("持っている子から 1〜3 体を選べ、渡した順に並び、選び直すと入れ替わる。後から得た子は勝手に入らない", async () => {
    const user = await newUser();
    for (const id of ["pet_01", "pet_02", "pet_03"]) await grant(user, id);
    expect(await setParty(user, ["pet_03", YUNO, "pet_01"])).toEqual(["pet_03", YUNO, "pet_01"]);
    expect(await setParty(user, ["pet_02"])).toEqual(["pet_02"]);
    await grant(user, "pet_04");
    expect(await myParty(user)).toEqual(["pet_02"]);
  });

  it("持っていない子・重複・4 体以上・空・空の要素は拒否し、前の編成が残る", async () => {
    const user = await newUser();
    for (const id of ["pet_01", "pet_02", "pet_03", "costume_01"]) await grant(user, id);
    await setParty(user, ["pet_01", YUNO]);
    const bad: [(string | null)[], RegExp][] = [
      [["pet_04"], /pet not owned/],
      [["pet_01", "pet_04"], /pet not owned/],
      [["costume_01"], /pet not owned/], // お湯わらしではない
      [["no_such_pet"], /pet not owned/],
      [["pet_01", "pet_01"], /duplicate pet/],
      [[YUNO, "pet_01", "pet_02", "pet_03"], /invalid party size/],
      [[], /invalid party size/],
      [["pet_01", null], /empty member/],
      [["pet_01", ""], /empty member/],
    ];
    for (const [ids, message] of bad) await expect(setParty(user, ids)).rejects.toThrow(message);
    await expect(commitAsUser(user, (tx) => tx`select public.set_pet_party(null)`)).rejects.toThrow(/invalid party size/);
    expect(await myParty(user)).toEqual(["pet_01", YUNO]);
  });

  it("他人だけが持っている子は選べず、他人の編成も変わらない", async () => {
    const [a, b] = [await newUser(), await newUser()];
    await grant(b, "pet_02");
    await expect(setParty(a, ["pet_02"])).rejects.toThrow(/pet not owned/);
    await setParty(a, [YUNO]);
    expect(await myParty(b)).toEqual([YUNO, "pet_02"]);
  });

  it("同時に選び直しても、どれか 1 つの編成だけが残る", async () => {
    const user = await newUser();
    for (const id of ["pet_01", "pet_02", "pet_03"]) await grant(user, id);
    const choices = [["pet_01", "pet_02"], ["pet_02", "pet_03", YUNO], ["pet_03"], [YUNO, "pet_01"]];
    await Promise.all(choices.map((c) => setParty(user, c)));
    expect(choices).toContainEqual(await myParty(user));
  });
});

describe("入浴の経験値", () => {
  it("アプリと同じ流れ（開始 → 完了）で、編成の子それぞれに 100【仮】、コインも同時に付き、履歴を本人が読める", async () => {
    const user = await newUser();
    for (const id of ["pet_01", "pet_02", "pet_03"]) await grant(user, id);
    await setParty(user, ["pet_02", YUNO]);
    const seen = await asUser(sql, user, async (tx) => {
      const [s] = await tx`select * from public.record_bath_start(${"Asia/Tokyo"})`;
      const before = await tx`select 1 from public.pet_exp_ledger`;
      await tx`select public.record_bath_finish(${s!.id})`;
      return {
        before,
        pets: await tx`select item_id, exp, level from public.user_pets order by item_id`,
        rows: await tx`select amount, item_ids, reason from public.pet_exp_ledger where bath_record_id = ${s!.id}`,
        coins: (await tx`select public.my_coin_balance()::int as b`)[0]!.b,
      };
    });
    expect(seen.before).toHaveLength(0); // 開始だけでは付かない
    expect(seen.pets).toEqual([
      { item_id: "pet_01", exp: 0, level: 1 },
      { item_id: "pet_02", exp: 100, level: 3 },
      { item_id: "pet_03", exp: 0, level: 1 },
      { item_id: YUNO, exp: 100, level: 3 },
    ]);
    expect(seen.rows).toEqual([{ amount: 100, item_ids: ["pet_02", YUNO], reason: "bath_finish" }]);
    expect(seen.coins).toBe(1000);
  });

  it("編成を選んでいなければ、受け取り順の 3 体に付く", async () => {
    const user = await newUser();
    for (const id of ["pet_01", "pet_02", "pet_03"]) await grant(user, id);
    await finish(user, await openRecord(user, "2026-12-10T12:00:00Z"));
    expect(await expOf(user)).toEqual({ [YUNO]: 100, pet_01: 100, pet_02: 100, pet_03: 0 });
  });

  it("再送・同時の完了でも 1 回分だけ", async () => {
    const user = await newUser();
    const rec = await openRecord(user, "2026-12-10T12:00:00Z");
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => finish(user, rec)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    await expect(finish(user, rec)).rejects.toThrow(/already finished/);
    expect((await pet(user))!.exp).toBe(100);
    expect(await expLedger(user)).toEqual([
      { amount: 100, item_ids: [YUNO], reason: "bath_finish", idempotency_key: "bath_finish:2026-12-10", bath_record_id: rec },
    ]);
  });

  // bath_day を入れる前の決め方では、同じ日に記録が 2 件できることがあった
  const sameDayPair = async (user: string) => [
    await openRecord(user, "2026-12-10T12:00:00Z", { bathDate: "2026-12-10" }),
    await openRecord(user, "2026-12-10T13:00:00Z", { bathDate: "2026-12-11" }),
  ];

  it("同じ日の記録が 2 件あっても 1 回分だけ。間に編成を替えても、替えた子に付かない", async () => {
    const user = await newUser();
    await grant(user, "pet_01");
    const [first, second] = await sameDayPair(user);
    await setParty(user, [YUNO]);
    await finish(user, first!);
    await setParty(user, ["pet_01"]);
    expect((await finish(user, second!)).finished_at).not.toBeNull();
    expect(await expOf(user)).toEqual({ [YUNO]: 100, pet_01: 0 });
    expect(await expLedger(user)).toHaveLength(1);
  });

  it("同じ日の 2 件を同時に完了しても 1 回分", async () => {
    const user = await newUser();
    const pair = await sameDayPair(user);
    await Promise.all(pair.map((id) => finish(user, id)));
    expect((await pet(user))!.exp).toBe(100);
    expect(await expLedger(user)).toHaveLength(1);
    expect(await getCoinBalance(sql, user)).toBe(1000);
  });

  it("別の日の 2 件を同時に完了すると、2 回分が欠けずに付く", async () => {
    const user = await newUser();
    const pair = [await openRecord(user, "2026-12-10T12:00:00Z"), await openRecord(user, "2026-12-11T12:00:00Z")];
    await Promise.all(pair.map((id) => finish(user, id)));
    expect(await pet(user)).toMatchObject({ exp: 200, level: 5 });
  });

  it("1 日の区切りは朝 4 時: 3:59 と 4:00 の開始は別の日で、それぞれに付く", async () => {
    const user = await newUser();
    await finish(user, await openRecord(user, "2026-12-10T03:59:59+09:00"));
    await finish(user, await openRecord(user, "2026-12-10T04:00:00+09:00"));
    expect((await expLedger(user)).map((r) => r.idempotency_key)).toEqual(["bath_finish:2026-12-09", "bath_finish:2026-12-10"]);
  });

  it.each([
    ["予定なし", "2026-12-10T12:00:00Z", undefined],
    ["5 時間遅れ", "2026-12-10T12:00:00Z", "2026-12-10T07:00:00Z"],
    ["1 時間早い", "2026-12-10T12:00:00Z", "2026-12-10T13:00:00Z"],
    ["とても長い入浴", "2026-10-01T12:00:00Z", undefined], // 完了は now() なので、開始が古いほど長い
  ])("遅延時間・入浴の長さで量が変わらない: %s", async (_name, startedAt, plannedAt) => {
    const user = await newUser();
    await finish(user, await openRecord(user, startedAt, { plannedAt }));
    expect((await pet(user))!.exp).toBe(100);
  });

  it.each(["passed", "failed", "undetermined"])("写真チェックの結果で量が変わらない: %s", async (result) => {
    const user = await newUser();
    const rec = await openRecord(user, "2026-12-10T12:00:00Z");
    await sql`update public.bath_records set photo_check_result = ${result}, photo_checked_at = now() where id = ${rec}`;
    await finish(user, rec);
    expect((await pet(user))!.exp).toBe(100);
  });

  it("サーバーのコインの付与（awardBathFinishCoins）だけを重ねても、経験値は増えない", async () => {
    const user = await newUser();
    const rec = await openRecord(user, "2026-12-10T12:00:00Z");
    await finish(user, rec);
    await awardBathFinishCoins(sql, { userId: user, bathRecordId: rec });
    expect((await pet(user))!.exp).toBe(100);
    expect(await expLedger(user)).toHaveLength(1);
    expect(await getCoinBalance(sql, user)).toBe(1000);
  });

  it("サーバーのコインの付与が先でも、経験値は完了のときに 1 回付く（冪等の管理が別）", async () => {
    const user = await newUser();
    const [first, second] = await sameDayPair(user);
    await sql`update public.bath_records set finished_at = now() where id = ${first!}`; // この機能の前に完了した記録
    await awardBathFinishCoins(sql, { userId: user, bathRecordId: first! });
    expect((await pet(user))!.exp).toBe(0);
    await finish(user, second!);
    expect((await pet(user))!.exp).toBe(100);
    expect(await getCoinBalance(sql, user)).toBe(1000);
  });

  it("履歴の合計と、いまの経験値が合う", async () => {
    const user = await newUser();
    await grant(user, "pet_01");
    await finish(user, await openRecord(user, "2026-12-10T12:00:00Z"));
    await setParty(user, ["pet_01"]);
    await finish(user, await openRecord(user, "2026-12-11T12:00:00Z"));
    const rows = await sql`
      select p.item_id, p.exp, coalesce(sum(l.amount), 0)::int as total from public.user_pets p
      left join public.pet_exp_ledger l on l.user_id = p.user_id and p.item_id = any (l.item_ids)
      where p.user_id = ${user} group by p.item_id, p.exp order by p.item_id`;
    expect(rows).toEqual([
      { item_id: "pet_01", exp: 200, total: 200 },
      { item_id: YUNO, exp: 100, total: 100 },
    ]);
  });

  it.each([
    ["経験値の履歴", "pet_exp_ledger", "insert"],
    ["育成の状態", "user_pets", "update"],
    ["コイン台帳", "coin_ledger", "insert"],
  ] as const)("%s に書けなければ、完了・コイン・経験値のどれも残らず、やり直せる", async (_name, table, event) => {
    const user = await newUser();
    const rec = await openRecord(user, "2026-12-10T12:00:00Z");
    await withFailingWrites(table, event, async () => {
      await expect(finish(user, rec)).rejects.toThrow(/write unavailable/);
      expect(await sql`select finished_at from public.bath_records where id = ${rec}`).toEqual([{ finished_at: null }]);
      expect(await getCoinBalance(sql, user)).toBe(0);
      expect(await expLedger(user)).toHaveLength(0);
      expect((await pet(user))!.exp).toBe(0);
    });
    await finish(user, rec);
    expect(await getCoinBalance(sql, user)).toBe(1000);
    expect((await pet(user))!.exp).toBe(100);
  });
});

describe("レベルと節目", () => {
  it("入浴で育ち、Lv5 で止まっても経験値はたまる。超えると、たまった分まで上がる", async () => {
    const user = await newUser();
    const levels: number[] = [];
    for (let day = 1; day <= 4; day++) {
      await finish(user, await openRecord(user, `2026-12-0${day}T12:00:00Z`));
      levels.push((await pet(user))!.level);
    }
    expect(levels).toEqual([3, 5, 5, 5]);
    expect((await pet(user))!.exp).toBe(400);
    const row = await breakMilestone(user);
    expect(row).toMatchObject({ item_id: YUNO, exp: 400, level: 9, milestone_cleared: 5 });
    // 入浴 4 日分と、プレイヤーレベル 5 のごほうび 1,000（#318）と、月のスタンプの 3 回目の 500【仮】（#342）
    expect(await getCoinBalance(sql, user)).toBe(4000 + 1000 + 500 - 500);
    expect(await sql`select amount, reason, idempotency_key from public.coin_ledger where user_id = ${user} and amount < 0`).toEqual([
      { amount: -500, reason: "pet_milestone", idempotency_key: `pet_milestone:${YUNO}:5` },
    ]);
  });

  it("超えた後は Lv10 で止まり、止まっている間も経験値はたまる。Lv10 は素材が無ければ拒否し、何も減らない", async () => {
    const user = await newUser();
    await fund(user, 10_000);
    await setExp(user, 1000);
    expect((await breakMilestone(user)).level).toBe(10); // Lv21 相当の経験値でも 10 まで
    await finish(user, await openRecord(user, "2026-12-10T12:00:00Z"));
    const before = await pet(user);
    expect(before).toMatchObject({ exp: 1100, level: 10, milestone_cleared: 5 });
    // Lv10 の先へ進むには、好感度の段階 2 が要る（Issue #346・D-339-1。段階 1 の上限は Lv10）。素材の確かめのため、段階 2 にしておく
    await setAffectionStage(sql, user, YUNO, 2);
    await expect(breakMilestone(user, YUNO, 10)).rejects.toThrow(/^insufficient materials$/);
    expect(await pet(user)).toEqual(before);
    expect(await getCoinBalance(sql, user)).toBe(10_000 - 500 + 1000);
  });

  it("コインが 1 枚でも足りなければ拒否し、何も変わらない。ちょうどなら超えられる", async () => {
    const user = await newUser();
    await setExp(user, 230);
    await fund(user, 499);
    const before = await pet(user);
    await expect(breakMilestone(user)).rejects.toThrow(/insufficient coins/);
    expect(await pet(user)).toEqual(before);
    expect(await getCoinBalance(sql, user)).toBe(499);
    await fund(user, 1);
    expect(await breakMilestone(user)).toMatchObject({ level: 5, milestone_cleared: 5 }); // 230 では Lv6 に届かない
    expect(await getCoinBalance(sql, user)).toBe(0);
  });

  it("Lv5 に届いていない・もう超えた・持っていない子は拒否し、何も減らない", async () => {
    const user = await newUser();
    await fund(user, 5000);
    await setExp(user, 199);
    await expect(breakMilestone(user)).rejects.toThrow(/milestone not reached/);
    await setExp(user, 200);
    await breakMilestone(user);
    await expect(breakMilestone(user)).rejects.toThrow(/^milestone already cleared$/); // 再送
    await expect(breakMilestone(user, "pet_01")).rejects.toThrow(/pet not owned/);
    await expect(commitAsUser(user, (tx) => tx`select public.break_pet_milestone(null, 5)`)).rejects.toThrow(/pet not owned/);
    expect(await getCoinBalance(sql, user)).toBe(4500);
  });

  it.each([
    ["経験値がちょうど", 200, 5],
    ["Lv10 の分までたまっている", 900, 10],
  ])("同時に何度押しても 1 回だけ減る: %s", async (_name, exp, level) => {
    const user = await newUser();
    await fund(user, 5000);
    await setExp(user, exp);
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => breakMilestone(user)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await getCoinBalance(sql, user)).toBe(4500);
    expect(await pet(user)).toMatchObject({ level, milestone_cleared: 5 });
  });

  it("2 体の節目を同時に超えても、残高は負にならない（1 体分しか無ければ 1 体だけ）", async () => {
    const user = await newUser();
    await grant(user, "pet_01");
    await setExp(user, 200);
    await setExp(user, 200, 0, "pet_01");
    await fund(user, 500);
    const results = await Promise.allSettled([breakMilestone(user), breakMilestone(user, "pet_01")]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await getCoinBalance(sql, user)).toBe(0);
  });

  it("節目と入浴の完了が重なっても、経験値もコインも欠けない", async () => {
    const user = await newUser();
    await fund(user, 500);
    await setExp(user, 200);
    const rec = await openRecord(user, "2026-12-10T12:00:00Z");
    await Promise.all([breakMilestone(user), finish(user, rec)]);
    expect(await pet(user)).toMatchObject({ exp: 300, level: 7, milestone_cleared: 5 });
    expect(await getCoinBalance(sql, user)).toBe(1000);
  });

  it("状態を書けなければ、コインの消費も残らない", async () => {
    const user = await newUser();
    await fund(user, 500);
    await setExp(user, 200);
    await withFailingWrites("user_pets", "update", async () => {
      await expect(breakMilestone(user)).rejects.toThrow(/write unavailable/);
    });
    expect(await getCoinBalance(sql, user)).toBe(500);
    expect(await pet(user)).toMatchObject({ level: 5, milestone_cleared: 0 });
  });
});

describe("ゆのすけの凸（累計の入浴の日数）", () => {
  it.each([
    [10, 1],
    [30, 2],
    [60, 3],
    [100, 4],
  ])("%i 日目の完了で %i になる（前の日まではならない）", async (days, awakening) => {
    const user = await newUser();
    await finishedDays(user, days - 2); // この機能の前の完了も数える
    await finish(user, await openRecord(user, "2026-12-09T12:00:00Z"));
    expect((await pet(user))!.awakening).toBe(awakening - 1);
    await finish(user, await openRecord(user, "2026-12-10T12:00:00Z"));
    expect((await pet(user))!.awakening).toBe(awakening);
  });

  it("同じ日の 2 件は 1 日、完了していない記録は 0 日と数える", async () => {
    const user = await newUser();
    await finishedDays(user, 8);
    await openRecord(user, "2026-12-01T12:00:00Z"); // 開始だけ
    await finish(user, await openRecord(user, "2026-12-10T12:00:00Z", { bathDate: "2026-12-10" }));
    await finish(user, await openRecord(user, "2026-12-10T13:00:00Z", { bathDate: "2026-12-11" }));
    expect((await pet(user))!.awakening).toBe(0); // 9 日
    await finish(user, await openRecord(user, "2026-12-12T12:00:00Z"));
    expect((await pet(user))!.awakening).toBe(1);
  });

  it("別の日の 2 件を同時に完了して 10 日になっても、数え落とさない", async () => {
    const user = await newUser();
    await finishedDays(user, 8);
    const pair = [await openRecord(user, "2026-12-10T12:00:00Z"), await openRecord(user, "2026-12-11T12:00:00Z")];
    await Promise.all(pair.map((id) => finish(user, id)));
    expect((await pet(user))!.awakening).toBe(1);
  });

  it("記録が減っても、凸は減らない。ほかの子の凸は進まず、編成に入っていなくても進む", async () => {
    const user = await newUser();
    await grant(user, "pet_01");
    await setParty(user, ["pet_01"]);
    await finishedDays(user, 9);
    await finish(user, await openRecord(user, "2026-12-10T12:00:00Z"));
    expect((await pet(user))!.awakening).toBe(1);
    expect((await pet(user, "pet_01"))!.awakening).toBe(0);
    await sql`delete from public.bath_records where user_id = ${user}`;
    await finish(user, await openRecord(user, "2026-12-12T12:00:00Z"));
    expect((await pet(user))!.awakening).toBe(1);
  });
});

describe("権限（RLS・関数）", () => {
  const TABLES = ["pet_exp_ledger", "user_pet_party", "user_pets"];

  it("新しい表はすべて RLS が有効で、強制もされている", async () => {
    const rows = await sql`
      select relname, relrowsecurity, relforcerowsecurity from pg_class
      where relnamespace = 'public'::regnamespace and relname = any (${TABLES}) order by relname`;
    expect(rows).toEqual(TABLES.map((relname) => ({ relname, relrowsecurity: true, relforcerowsecurity: true })));
  });

  it("本人だけが読める。他人・利用者が分からない状態では 0 行、anon は拒否", async () => {
    const [owner, other] = [await newUser(), await newUser()];
    await setParty(owner, [YUNO]);
    await finish(owner, await openRecord(owner, "2026-12-10T12:00:00Z"));
    for (const table of TABLES) {
      const read = (tx: postgres.TransactionSql) => tx`select user_id from ${tx("public." + table)} where user_id = ${owner}`;
      expect(await asUser(sql, owner, read)).toHaveLength(1);
      expect(await asUser(sql, other, read)).toHaveLength(0);
      expect(await asUser(sql, null, read)).toHaveLength(0);
      await expect(asRole(sql, "anon", read)).rejects.toThrow(/permission denied/);
    }
  });

  it("利用者・anon は、経験値・レベル・凸・編成・履歴を直接書き込めない", async () => {
    const user = await newUser();
    const attempts: ((tx: postgres.TransactionSql) => Promise<unknown>)[] = [
      (tx) => tx`update public.user_pets set exp = 9999`,
      (tx) => tx`update public.user_pets set level = 10`,
      (tx) => tx`update public.user_pets set milestone_cleared = 5`,
      (tx) => tx`update public.user_pets set awakening = 4`,
      (tx) => tx`insert into public.user_pets (user_id, item_id, first_user_item_id) values (${user}, ${"pet_04"}, 1)`,
      (tx) => tx`delete from public.user_pets`,
      (tx) => tx`insert into public.user_pet_party (user_id, slot, item_id) values (${user}, 1, ${YUNO})`,
      (tx) => tx`update public.user_pet_party set slot = 2`,
      (tx) => tx`delete from public.user_pet_party`,
      (tx) => tx`insert into public.pet_exp_ledger (user_id, amount, item_ids, reason, idempotency_key) values (${user}, 1, array['x'], 'x', 'x')`,
      (tx) => tx`update public.pet_exp_ledger set amount = 1`,
      (tx) => tx`delete from public.pet_exp_ledger`,
    ];
    for (const attempt of attempts) {
      await expect(asUser(sql, user, attempt)).rejects.toThrow(/permission denied/);
      await expect(asRole(sql, "anon", attempt)).rejects.toThrow(/permission denied/);
    }
    expect(await pet(user)).toEqual({ exp: 0, level: 1, milestone_cleared: 0, awakening: 0 });
  });

  it("利用者が呼べるのは 3 つ（編成を読む・選ぶ、節目）だけ。anon はどれも呼べない。すべて search_path を固定している", async () => {
    const rows = await sql`
      select p.proname, p.prosecdef, p.proconfig,
        has_function_privilege('authenticated', p.oid, 'execute') as by_user, has_function_privilege('anon', p.oid, 'execute') as by_anon
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = any (${[
        "award_bath_pet_exp",
        "break_pet_milestone",
        "grant_item",
        "grant_starter_pet",
        "my_pet_party",
        "pet_growth_settings",
        "pet_level_for",
        "pet_party",
        "profiles_grant_starter_pet",
        "record_bath_finish",
        "refresh_yunosuke_awakening",
        "set_pet_party",
      ]}) order by p.proname`;
    expect(rows).toHaveLength(12);
    expect(rows.filter((r) => r.by_user).map((r) => r.proname)).toEqual([
      "break_pet_milestone",
      "my_pet_party",
      "record_bath_finish",
      "set_pet_party",
    ]);
    expect(rows.filter((r) => r.by_anon)).toHaveLength(0);
    expect(rows.every((r) => r.proconfig?.[0] === 'search_path=""')).toBe(true);
    // SECURITY DEFINER でないのは、データを読まない計算の 2 つだけ
    expect(rows.filter((r) => !r.prosecdef).map((r) => r.proname)).toEqual(["pet_growth_settings", "pet_level_for"]);
  });

  it("利用者が分からない状態・anon では、編成も節目も変えられない", async () => {
    await expect(asUser(sql, null, (tx) => tx`select public.set_pet_party(array[${YUNO}])`)).rejects.toThrow(/not authenticated/);
    await expect(asUser(sql, null, (tx) => tx`select public.break_pet_milestone(${YUNO}, 5)`)).rejects.toThrow(/not authenticated/);
    expect(await asUser(sql, null, (tx) => tx`select public.my_pet_party() as p`)).toEqual([{ p: [] }]);
    await expect(asRole(sql, "anon", (tx) => tx`select public.set_pet_party(array[${YUNO}])`)).rejects.toThrow(/permission denied/);
    await expect(asRole(sql, "anon", (tx) => tx`select public.break_pet_milestone(${YUNO}, 5)`)).rejects.toThrow(/permission denied/);
    await expect(asRole(sql, "anon", (tx) => tx`select public.my_pet_party()`)).rejects.toThrow(/permission denied/);
  });

  it("節目は自分の子にだけ効き、他人の子・コインは変わらない。他人の記録の完了では経験値が付かない", async () => {
    const [a, b] = [await newUser(), await newUser()];
    await setExp(b, 200);
    await fund(b, 500);
    await expect(breakMilestone(a)).rejects.toThrow(/milestone not reached/);
    await expect(finish(a, await openRecord(b, "2026-12-10T12:00:00Z"))).rejects.toThrow(/not found/);
    expect(await pet(a)).toMatchObject({ exp: 0, level: 1 });
    expect(await pet(b)).toMatchObject({ exp: 200, level: 5, milestone_cleared: 0 });
    expect(await getCoinBalance(sql, b)).toBe(500);
  });
});

describe("登録済みの人への埋め戻し", () => {
  let old: Awaited<ReturnType<typeof createTestDatabase>>;
  let plain: string;
  let owner: string;
  let noProfile: string;
  let during: string;

  beforeAll(async () => {
    old = await createTestDatabase({ stopBefore: MIGRATION });
    const db = old.sql;
    plain = await newUser(db);
    owner = await newUser(db);
    noProfile = await newUser(db);
    during = randomUUID();
    await db`delete from public.profiles where user_id = ${noProfile}`; // プロフィールの仕組みより前の人の再現
    for (const id of ["pet_02", "pet_01", "pet_02", "costume_01"]) await grant(owner, id, db);
    await finishedDays(owner, 30, db);
    await openRecord(owner, "2026-12-01T12:00:00Z", { bathDate: "2026-12-01", finishedAt: "2026-12-01T12:20:00Z" }, db);
    await openRecord(owner, "2026-12-01T13:00:00Z", { bathDate: "2026-12-02", finishedAt: "2026-12-01T13:20:00Z" }, db);

    // 適用の途中に登録が重なる場合: 登録がまだ確定していないうちに適用を始める
    let migrated: Promise<void> | undefined;
    await db.begin(async (tx) => {
      await tx`insert into auth.users (id) values (${during})`;
      migrated = old.applyRest();
      migrated.catch(() => {}); // 失敗は下の await で受け取る
      await tx`select pg_sleep(0.5)`;
    });
    await migrated;
  });
  afterAll(async () => {
    await old?.drop();
  });

  it("適用前から居た人・プロフィールの無い人・適用中に登録した人も、全員がゆのすけを 1 体だけ持つ", async () => {
    for (const user of [plain, owner, noProfile, during]) {
      expect(await yunosukeCount(user, old.sql)).toBe(1);
      expect(await pet(user, YUNO, old.sql)).toMatchObject({ exp: 0, level: 1, milestone_cleared: 0 });
    }
  });

  it("適用後に登録した人も 1 体受け取る", async () => {
    expect(await yunosukeCount(await newUser(old.sql), old.sql)).toBe(1);
  });

  it("すでに持っていたお湯わらしも状態ができる（同じ子の 2 体目は 1 行にまとまり、所持品は減らない）", async () => {
    const rows = await old.sql`select item_id, exp, level from public.user_pets where user_id = ${owner} order by first_user_item_id`;
    expect(rows).toEqual([
      { item_id: "pet_02", exp: 0, level: 1 },
      { item_id: "pet_01", exp: 0, level: 1 },
      { item_id: YUNO, exp: 0, level: 1 },
    ]);
    expect(await old.sql`select 1 from public.user_items where user_id = ${owner}`).toHaveLength(5);
  });

  it("適用前の完了（31 日分）で凸が 2 になり、入浴の経験値とコインはさかのぼって付かない", async () => {
    expect((await pet(owner, YUNO, old.sql))!.awakening).toBe(2);
    expect((await pet(plain, YUNO, old.sql))!.awakening).toBe(0);
    expect(await old.sql`select 1 from public.pet_exp_ledger`).toHaveLength(0);
    // コインは、プレイヤーレベルのごほうび（#318）だけがさかのぼって渡る
    expect(await old.sql`select 1 from public.coin_ledger where reason <> 'level_reward'`).toHaveLength(0);
  });
});
