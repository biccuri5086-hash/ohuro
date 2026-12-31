// お湯わらしの強化 2 回目（Lv100 まで。Issue #309・D-286-3）の DB 側の検証。
// 経験値の表・節目のコインと素材・足りないときの拒否・二度押し・適用前に育てた子。Lv5 までと入浴の経験値は tests/db/pet-growth.test.ts
// 好感度の段階でレベル上限が決まる（Issue #346・D-339-1。最大の段階で Lv50【仮】）。ここでは利用者のゆのすけを最大の段階にしておき、
// Lv50 より先の節目は、テスト DB の中でだけ上限を Lv100 に差し替えて（withLevelCaps）確かめる。上限そのものは tests/db/affection-rewards.test.ts
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { PET_LEVEL_CAP, PET_MILESTONES, STARTER_PET_ID, petLevelFor, petMilestoneCost, petTotalExpFor } from "@/lib/game/growth";
import { AFFECTION_MAX_STAGE } from "@/lib/game/affection";
import { MATERIALS } from "@/lib/game/materials";
import { asRole, asUser, createTestDatabase, setAffectionStage, withLevelCaps, type Sql } from "./helpers";

const YUNO = STARTER_PET_ID;
/** Lv50 より先を確かめるときの、テスト DB の中だけのレベル上限 */
const NO_AFFECTION_CAP = Array.from({ length: AFFECTION_MAX_STAGE }, () => PET_LEVEL_CAP);
type Amounts = Record<string, number>;

let sql: Sql;
let drop: () => Promise<void>;

beforeAll(async () => {
  ({ sql, drop } = await createTestDatabase());
});
afterAll(async () => {
  await drop?.();
});

/**
 * コイン・素材・経験値・超えた節目を決めて利用者を作る。
 * ゆのすけの好感度は、ふだんの DB では最大の段階にする（stage で変えられる）。適用前の DB（db を渡したとき）では好感度の表が無いので付けない
 */
async function newUser(
  opts: { coins?: number; materials?: Amounts; exp?: number; cleared?: number; stage?: number } = {},
  db: Sql = sql,
): Promise<string> {
  const id = randomUUID();
  await db`insert into auth.users (id) values (${id})`;
  if (opts.coins) await db`select public.award_coins(${id}, ${opts.coins}, 'test', 'fund')`;
  for (const [material, amount] of Object.entries(opts.materials ?? {})) await give(id, material, amount);
  await setPet(id, opts.exp ?? 0, opts.cleared ?? 0, YUNO, db);
  const stage = opts.stage ?? (db === sql ? AFFECTION_MAX_STAGE : 0);
  if (stage > 1) await setAffectionStage(db, id, YUNO, stage);
  return id;
}
const give = (userId: string, material: string, amount: number) =>
  sql`insert into public.material_ledger (user_id, material_id, amount, reason, idempotency_key) values (${userId}, ${material}, ${amount}, 'test', ${randomUUID()})`;
const setPet = (userId: string, exp: number, cleared: number, itemId = YUNO, db: Sql = sql) =>
  db`update public.user_pets set exp = ${exp}, milestone_cleared = ${cleared}, level = public.pet_level_for(${exp}, ${cleared})
     where user_id = ${userId} and item_id = ${itemId}`;

const cross = async (userId: string, milestone: number | null, itemId = YUNO) =>
  (await sql.begin(async (tx) => {
    await tx.unsafe("set local role authenticated");
    await tx`select set_config('request.jwt.claim.sub', ${userId}, true)`;
    return (await tx`select exp, level, milestone_cleared from public.break_pet_milestone(${itemId}, ${milestone})`)[0]!;
  })) as postgres.Row;

async function state(userId: string) {
  const [pet] = await sql`select exp, level, milestone_cleared from public.user_pets where user_id = ${userId} and item_id = ${YUNO}`;
  const [c] = await sql`select public.coin_balance(${userId})::int as n`;
  const rows = await sql`select material_id, quantity from public.user_materials where user_id = ${userId}`;
  return { ...pet, coins: c!.n as number, materials: Object.fromEntries(rows.map((m) => [m.material_id, m.quantity])) as Amounts };
}

describe("設定と growth.ts の一致", () => {
  it("経験値の表: 10 レベルごとに 30 ずつ増え、Lv100 まで写しと同じ。合計 18,180", async () => {
    const rows = await sql`select l as level, public.pet_total_exp_for(l) as total from generate_series(1, ${PET_LEVEL_CAP}::int) l`;
    const totals = rows.map((r) => r.total as number);
    expect(totals).toEqual(rows.map((r) => petTotalExpFor(r.level)));
    const steps = totals.slice(1).map((t, i) => t - totals[i]!);
    expect(steps).toEqual(Array.from({ length: 99 }, (_, i) => 50 + 30 * Math.floor(i / 10)));
    expect(totals.at(-1)).toBe(18_180);
  });

  it("レベルの計算が、すべてのレベルの境目と節目で写しと同じ", async () => {
    const exps = Array.from({ length: 100 }, (_, i) => petTotalExpFor(i + 1)).flatMap((t) => [Math.max(0, t - 1), t]);
    const rows = await sql`select e as exp, c as cleared, public.pet_level_for(e, c) as level
      from unnest(${[...exps, 1_000_000]}::int[]) e, generate_series(0, 95, 5) c`;
    expect(rows).toHaveLength(201 * 20);
    expect(rows.filter((r) => r.level !== petLevelFor(r.exp, r.cleared))).toEqual([]);
  });

  it("節目のコインと素材が D-286-3 の表の写しと同じで、合計が 95,000・2,610・675・120。利用者が読める", async () => {
    const user = await newUser();
    const { milestones, materials } = await asUser(sql, user, async (tx) => ({
      milestones: await tx`select level, coins from public.pet_milestones order by level`,
      materials: await tx`select level, material_id, quantity from public.pet_milestone_materials`,
    }));
    expect(
      milestones.map((m) => ({
        ...m,
        materials: Object.fromEntries(materials.filter((x) => x.level === m.level).map((x) => [x.material_id, x.quantity])),
      })),
    ).toEqual(PET_MILESTONES);
    expect(milestones.reduce((n, m) => n + m.coins, 0)).toBe(95_000);
    const total = (id: string) => materials.filter((m) => m.material_id === id).reduce((n, m) => n + m.quantity, 0);
    expect(MATERIALS.map((m) => total(m.id))).toEqual([2610, 675, 120]);
  });
});

describe("節目", () => {
  it("合計ちょうどのコインと素材で、Lv5 から Lv95 まで順に超えて Lv100 になり、残りは 0。その先は無い", async () => {
    const user = await newUser({ coins: 95_000, materials: { yunohana: 2610, yudama: 675, yunokessho: 120 }, exp: 18_180 });
    let before = await state(user);
    const crossAndCheck = async ({ level, coins, materials }: (typeof PET_MILESTONES)[number]) => {
      expect(await cross(user, level)).toEqual({ exp: 18_180, level: level + 5, milestone_cleared: level });
      const now = await state(user);
      expect(before.coins - now.coins).toBe(coins);
      for (const { id } of MATERIALS) expect(before.materials[id]! - now.materials[id]!).toBe(materials[id] ?? 0);
      before = now;
    };
    // いまの上限（最大の段階で Lv50【仮】）では Lv45 の節目まで超えられ、Lv50 の節目はコインも素材も使わずに拒否する
    for (const milestone of PET_MILESTONES.filter((m) => m.level < 50)) await crossAndCheck(milestone);
    await expect(cross(user, 50)).rejects.toThrow(/^level cap reached$/);
    expect(await state(user)).toEqual(before);
    // その先の節目の費用は、テスト DB の中でだけ上限を Lv100 にして確かめる
    await withLevelCaps(sql, NO_AFFECTION_CAP, async () => {
      for (const milestone of PET_MILESTONES.filter((m) => m.level >= 50)) await crossAndCheck(milestone);
    });
    expect(before).toMatchObject({ level: 100, coins: 0, materials: { yunohana: 0, yudama: 0, yunokessho: 0 } });
    await expect(cross(user, 100)).rejects.toThrow(/^milestone not found$/);
    expect(await sql`select amount, idempotency_key from public.material_ledger where user_id = ${user} and amount < 0 order by id limit 1`).toEqual([
      { amount: -5, idempotency_key: `pet_milestone:${YUNO}:10` },
    ]);
  });

  const lv70 = petMilestoneCost(70)!;
  it.each([
    ["コイン", 6999, {}, "insufficient coins"],
    ["湯の花", 7000, { yunohana: 249 }, "insufficient materials"],
    ["湯玉", 7000, { yudama: 74 }, "insufficient materials"],
    ["湯の結晶", 7000, { yunokessho: 17 }, "insufficient materials"],
  ])("%s が 1 つ足りなければ拒否し、コインも素材もレベルも変わらない。足せば超えられる", async (_name, coins, less, message) => {
    const user = await newUser({ coins, materials: { ...lv70.materials, ...less }, exp: 18_180, cleared: 65 });
    // Lv70 はいまの上限（Lv50【仮】）の先なので、テスト DB の中でだけ上限を Lv100 にする
    await withLevelCaps(sql, NO_AFFECTION_CAP, async () => {
      const before = await state(user);
      await expect(cross(user, 70)).rejects.toThrow(new RegExp(`^${message}$`));
      expect(await state(user)).toEqual(before);
      if (coins < 7000) await sql`select public.award_coins(${user}, 1, 'test', 'more')`;
      for (const id of Object.keys(less)) await give(user, id, 1);
      expect(await cross(user, 70)).toMatchObject({ level: 75, milestone_cleared: 70 });
      expect(await state(user)).toMatchObject({ coins: 0, materials: { yunohana: 0, yudama: 0, yunokessho: 0 } });
    });
  });

  it("経験値がたまっていても、同じ節目の二度押し・再送で次の節目まで払わない", async () => {
    const user = await newUser({ coins: 50_000, materials: { yunohana: 500 }, exp: 18_180, cleared: 5 });
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => cross(user, 10)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    await expect(cross(user, 10)).rejects.toThrow(/^milestone already cleared$/);
    expect(await state(user)).toMatchObject({ level: 15, milestone_cleared: 10, coins: 49_000, materials: { yunohana: 495 } });
  });

  it("先の節目・届いていない節目・節目ではないレベル・null は拒否し、何も減らない", async () => {
    const user = await newUser({ coins: 50_000, materials: { yunohana: 500 }, exp: 499, cleared: 5 }); // Lv10
    const before = await state(user);
    await expect(cross(user, 15)).rejects.toThrow(/^milestone not reached$/);
    for (const m of [0, -5, 7, 100, null]) await expect(cross(user, m)).rejects.toThrow(/^milestone not found$/);
    await setPet(user, 449, 5); // Lv9
    await expect(cross(user, 10)).rejects.toThrow(/^milestone not reached$/);
    await setPet(user, 499, 5);
    expect(await state(user)).toEqual(before);
  });

  it("2 体が同時に超えても、素材は 1 体分しか無ければ 1 体だけ", async () => {
    const user = await newUser({ coins: 50_000, materials: { yunohana: 5 }, exp: 1000, cleared: 5 });
    await sql`select public.grant_item(${user}, 'pet_01', 'grant')`;
    await setPet(user, 1000, 5, "pet_01");
    await setAffectionStage(sql, user, "pet_01", AFFECTION_MAX_STAGE);
    const results = await Promise.allSettled([cross(user, 10), cross(user, 10, "pet_01")]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await state(user)).toMatchObject({ coins: 49_000, materials: { yunohana: 0 } });
  });

  it.each([["material_ledger", "insert"], ["user_pets", "update"]])("途中（%s）で失敗すると、コインも素材も戻る", async (table, event) => {
    const user = await newUser({ coins: 1000, materials: { yunohana: 5 }, exp: 1000, cleared: 5 });
    const before = await state(user);
    await sql.unsafe(`create function public.test_write_failure() returns trigger language plpgsql as $$ begin raise exception 'write unavailable'; end $$;
      create trigger test_write_failure before ${event} on public.${table} for each row execute function public.test_write_failure();`);
    try {
      await expect(cross(user, 10)).rejects.toThrow(/write unavailable/);
    } finally {
      await sql.unsafe(`drop trigger test_write_failure on public.${table}; drop function public.test_write_failure();`);
    }
    expect(await state(user)).toEqual(before);
  });

  it("利用者・anon は、節目の費用を書き換えられず、計算の関数も呼べない", async () => {
    const user = await newUser();
    const attempts: ((tx: postgres.TransactionSql) => Promise<unknown>)[] = [
      (tx) => tx`update public.pet_milestones set coins = 1`,
      (tx) => tx`delete from public.pet_milestone_materials`,
      (tx) => tx`select public.pet_total_exp_for(5)`,
    ];
    for (const attempt of attempts) {
      await expect(asUser(sql, user, attempt)).rejects.toThrow(/permission denied/);
      await expect(asRole(sql, "anon", attempt)).rejects.toThrow(/permission denied/);
    }
    expect(await sql`select relname from pg_class where relname in ('pet_milestones', 'pet_milestone_materials') and relrowsecurity and relforcerowsecurity`).toHaveLength(2);
  });
});

describe("適用前に育てた子", () => {
  it("レベル・経験値・超えた節目・凸がそのまま残り、次の入浴の後も下がらない。Lv10 の節目へ進める", async () => {
    const db = await createTestDatabase({ stopBefore: "20261229090000_player_level.sql" });
    try {
      const users: string[] = [];
      for (const [exp, cleared] of [[0, 0], [199, 0], [5000, 0], [200, 5], [449, 5], [450, 5], [20_000, 5]] as const) {
        users.push(await newUser({ exp, cleared }, db.sql));
      }
      const read = () => db.sql`select user_id, item_id, exp, level, milestone_cleared, awakening from public.user_pets order by user_id`;
      const before = [...(await read())];
      await db.applyRest();
      expect([...(await read())]).toEqual(before);
      expect(await db.sql`select 1 from public.user_pets where level <> public.pet_level_for(exp, milestone_cleared)`).toHaveLength(0);

      const user = users.at(-1)!;
      // Lv10 の先へ進むには好感度の段階 2 が要る（Issue #346・D-339-1）。適用の後に付ける（適用前の DB には好感度の表が無い）
      await setAffectionStage(db.sql, user, YUNO, 2);
      await db.sql`insert into public.material_ledger (user_id, material_id, amount, reason, idempotency_key) values (${user}, 'yunohana', 5, 'test', 'x')`;
      await db.sql.begin(async (tx) => {
        await tx.unsafe("set local role authenticated");
        await tx`select set_config('request.jwt.claim.sub', ${user}, true)`;
        const [rec] = await tx`select id from public.record_bath_start('Asia/Tokyo')`;
        await tx`select public.record_bath_finish(${rec!.id})`; // 1,000 コイン
        expect(await tx`select level, exp from public.user_pets`).toEqual([{ level: 10, exp: 20_100 }]);
        expect((await tx`select level from public.break_pet_milestone(${YUNO}, 10)`)[0]).toEqual({ level: 15 });
      });
    } finally {
      await db.drop();
    }
  });
});
