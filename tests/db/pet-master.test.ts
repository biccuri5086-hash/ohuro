// お湯わらし 12 体のマスタ（Issue #299・D-286-1）の検証。
// TS の一覧との一致、適用しても所持品・育成・排出の表が変わらないこと、12 体が今のガチャから出ないこと
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FURNITURE_ITEMS } from "@/lib/game/furniture";
import { GACHA_PETS, PLACEHOLDER_PET_IDS, STARTER_PET } from "@/lib/game/pets";
import { createTestDatabase, type Sql } from "./helpers";

const MIGRATION = "20261227150000_pet_master.sql";
const GACHA_MIGRATION = "20261231090000_gacha_catalog.sql";
const BACKGROUNDS_MIGRATION = "20261231100000_gacha_backgrounds.sql";
/** アプリの呼び口（Issue #398）。上の表に依存するので一緒に外す */
const APP_RPC_MIGRATION = "20261231110000_gacha_app_rpc.sql";
// 部屋の枠はガチャの品目に品目の対応を付けるので、ガチャのマイグレーションを外すときは一緒に外す
const ROOM_MIGRATION = "20261231120000_room_slots.sql";
/** 置き換える前の抽選の関数 draw_gacha に渡していた消費量【仮】 */
const OLD_COST = 30;
const NEW_IDS: string[] = GACHA_PETS.map((p) => p.id);
/** applyRest は後のマイグレーションも適用する。その後から足した品目（Issue #300 の家具） */
const LATER_IDS: string[] = FURNITURE_ITEMS.map((f) => f.id);

type Db = Awaited<ReturnType<typeof createTestDatabase>>;

async function newUser(sql: Sql): Promise<string> {
  const id = randomUUID();
  await sql`insert into auth.users (id) values (${id})`;
  return id;
}

describe("マスタと src/lib/game/pets.ts の一致", () => {
  let db: Db;
  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterAll(async () => {
    await db?.drop();
  });

  it("12 体の識別子・名前・★が同じ", async () => {
    const rows = await db.sql`select id, name, rarity_tier as stars from public.items where kind = 'pet' and id in ${db.sql(NEW_IDS)}`;
    const byId = (a: { id?: string }, b: { id?: string }) => (a.id! < b.id! ? -1 : 1);
    expect([...rows].sort(byId)).toEqual([...GACHA_PETS].sort(byId));
  });

  it("DB のお湯わらしは、12 体・ゆのすけ・仮のペット 4 体で全部（どの一覧にも無い子がいない）", async () => {
    const rows = await db.sql`select id, name from public.items where kind = 'pet'`;
    expect(rows.map((r) => r.id).sort()).toEqual([...NEW_IDS, STARTER_PET.id, ...PLACEHOLDER_PET_IDS].sort());
    expect(rows.find((r) => r.id === STARTER_PET.id)?.name).toBe(STARTER_PET.name);
    for (const id of PLACEHOLDER_PET_IDS) expect(rows.find((r) => r.id === id)?.name).toMatch(/^仮のペット/);
  });

  it("12 体はガチャの排出の表に入っていて（Issue #382）、新しく登録した人が受け取るのはゆのすけだけ", async () => {
    expect(await db.sql`select 1 from public.gacha_pool where item_id in ${db.sql(NEW_IDS)}`).toHaveLength(12);
    const user = await newUser(db.sql);
    expect(await db.sql`select item_id from public.user_items where user_id = ${user}`).toEqual([{ item_id: STARTER_PET.id }]);
  });
});

describe("適用前から居る利用者と、適用前からある排出の表", () => {
  let db: Db;
  let owner: string;
  let before: Awaited<ReturnType<typeof snapshot>>;

  /** 適用で変わってはいけない表の中身 */
  async function snapshot(sql: Sql) {
    return {
      userItems: await sql`select * from public.user_items order by id`,
      userPets: await sql`select * from public.user_pets order by user_id, item_id`,
      party: await sql`select * from public.user_pet_party order by user_id, item_id`,
      ledger: await sql`select * from public.coin_ledger order by id`,
      pool: await sql`select * from public.gacha_pool order by item_id`,
      draws: await sql`select * from public.gacha_draws order by id`,
      oldItems: await sql`select * from public.items where id not in ${sql([...NEW_IDS, ...LATER_IDS])} order by id`,
    };
  }

  beforeAll(async () => {
    // 後のガチャの置き換え（Issue #382）は適用しない。お湯わらしの登録だけで何も変わらないことを見る
    db = await createTestDatabase({ stopBefore: MIGRATION, omitMigrations: [GACHA_MIGRATION, BACKGROUNDS_MIGRATION, APP_RPC_MIGRATION, ROOM_MIGRATION] });
    const { sql } = db;
    owner = await newUser(sql);
    await newUser(sql); // ゆのすけだけの人
    for (const id of ["pet_01", "pet_04", "pet_01", "costume_01", "furniture_02"]) {
      await sql`select public.grant_item(${owner}, ${id}, 'grant')`;
    }
    await sql`insert into public.user_pet_party (user_id, item_id, slot) values (${owner}, 'pet_01', 1)`;
    // テスト用の仮の重み（本番値ではない）。レア度 1〜4 の品目を 1 つずつ入れ、同じレア度の 12 体が混ざらないことを見る
    await sql`insert into public.gacha_pool (item_id, weight) values ('pet_01', 1), ('pet_02', 1), ('pet_03', 1), ('pet_04', 1)`;
    await sql`insert into public.coin_ledger (user_id, amount, reason, idempotency_key) values (${owner}, ${OLD_COST * 301}, 'test', 'fund')`;
    await sql`select public.draw_gacha(${owner}, ${OLD_COST}, 'before')`;
    before = await snapshot(sql);
    await db.applyRest();
  });
  afterAll(async () => {
    await db?.drop();
  });

  it("所持品・育成・編成・コイン・排出の表・履歴・既存のマスタが、1 行も変わらない", async () => {
    expect(before.userItems).toHaveLength(8); // ゆのすけ 2 人分 + 付与 5 + ガチャ 1
    expect(before.party).toHaveLength(1);
    expect(before.oldItems).toHaveLength(13);
    expect(await snapshot(db.sql)).toEqual(before);
  });

  it("適用後に 300 回引いても、排出の表の 4 品目だけが出て、12 体は出ない", async () => {
    const rows = await db.sql<{ item_id: string; total_weight: number }[]>`
      select (d).item_id, (d).total_weight from (
        select public.draw_gacha(${owner}, ${OLD_COST}, 'after-' || g) as d from generate_series(1, 300) g offset 0
      ) t`;
    expect(rows).toHaveLength(300);
    expect([...new Set(rows.map((r) => r.item_id))].sort()).toEqual([...PLACEHOLDER_PET_IDS]);
    expect(rows.every((r) => r.total_weight === 4)).toBe(true);
    expect(await db.sql`select 1 from public.user_items where item_id in ${db.sql(NEW_IDS)}`).toHaveLength(0);
  });
});
