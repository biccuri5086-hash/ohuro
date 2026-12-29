import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FURNITURE_KINDS, FURNITURE_SIZES } from "@/lib/game/furniture";
import { HOME_COORDINATE_MAX, HOME_COORDINATE_MIN, HOME_FURNITURE_MAX } from "@/lib/game/home-layout";
import { asRole, asUser, createTestDatabase, type Sql } from "./helpers";

let sql: Sql;
let drop: () => Promise<void>;
const alice = randomUUID();
const bob = randomUUID();
let aliceFurniture: string;
let alicePet: string;
let aliceCostume: string;
let bobFurniture: string;
let bobPet: string;
let bobCostume: string;
let spareCostume: string;
let spareFurniture: string;

async function grant(user: string, item: string): Promise<string> {
  const [row] = await sql<{ id: string }[]>`select id from public.grant_item(${user}, ${item}, 'grant')`;
  if (!row) throw new Error("所持品の準備に失敗しました");
  return row.id;
}

beforeAll(async () => {
  ({ sql, drop } = await createTestDatabase());
  await sql`insert into auth.users (id) values (${alice}), (${bob})`;
  aliceFurniture = await grant(alice, "furniture_01");
  alicePet = await grant(alice, "pet_01");
  aliceCostume = await grant(alice, "costume_01");
  spareFurniture = await grant(alice, "furniture_02");
  spareCostume = await grant(alice, "costume_02");
  bobFurniture = await grant(bob, "furniture_01");
  bobPet = await grant(bob, "pet_01");
  bobCostume = await grant(bob, "costume_01");
  await sql`insert into public.home_furniture (user_id, slot, user_item_id, x, y)
    values (${alice}, 1, ${aliceFurniture}, 1, 2), (${bob}, 1, ${bobFurniture}, 3, 4)`;
  await sql`insert into public.pet_costumes (user_id, pet_user_item_id, costume_user_item_id)
    values (${alice}, ${alicePet}, ${aliceCostume}), (${bob}, ${bobPet}, ${bobCostume})`;
});

afterAll(async () => { await drop?.(); });

describe("家具配置・衣装（Issue #165）", () => {
  it("RLS が有効・強制で、本人の行だけ読める", async () => {
    const rows = await sql`select relname, relrowsecurity, relforcerowsecurity from pg_class
      where oid in ('public.home_furniture'::regclass, 'public.pet_costumes'::regclass) order by relname`;
    expect(rows).toEqual([
      { relname: "home_furniture", relrowsecurity: true, relforcerowsecurity: true },
      { relname: "pet_costumes", relrowsecurity: true, relforcerowsecurity: true },
    ]);
    for (const user of [alice, bob]) {
      expect(await asUser(sql, user, (tx) => tx`select user_id from public.home_furniture`)).toEqual([{ user_id: user }]);
      expect(await asUser(sql, user, (tx) => tx`select user_id from public.pet_costumes`)).toEqual([{ user_id: user }]);
    }
    expect(await asUser(sql, null, (tx) => tx`select * from public.home_furniture`)).toHaveLength(0);
    expect(await asUser(sql, null, (tx) => tx`select * from public.pet_costumes`)).toHaveLength(0);
    await expect(asRole(sql, "anon", (tx) => tx`select * from public.home_furniture`)).rejects.toThrow(/permission denied/);
    await expect(asRole(sql, "anon", (tx) => tx`select * from public.pet_costumes`)).rejects.toThrow(/permission denied/);
  });

  it("本人は家具の配置・移動・解除、衣装の変更・解除・再装備ができる", async () => {
    await asUser(sql, alice, async (tx) => {
      expect(await tx`insert into public.home_furniture (user_id, slot, user_item_id, x, y)
        values (${alice}, 2, ${spareFurniture}, ${HOME_COORDINATE_MIN}, ${HOME_COORDINATE_MAX}) returning slot`).toEqual([{ slot: 2 }]);
      expect(await tx`update public.home_furniture set x = 5, y = 6 where slot = 2 returning x, y`).toEqual([{ x: 5, y: 6 }]);
      expect(await tx`delete from public.home_furniture where slot = 2 returning slot`).toEqual([{ slot: 2 }]);
      expect(await tx`update public.pet_costumes set costume_user_item_id = ${spareCostume} returning costume_user_item_id`).toEqual([{ costume_user_item_id: spareCostume }]);
      expect(await tx`delete from public.pet_costumes returning pet_user_item_id`).toEqual([{ pet_user_item_id: alicePet }]);
      expect(await tx`insert into public.pet_costumes values (${alice}, ${alicePet}, ${aliceCostume}) returning pet_user_item_id`).toEqual([{ pet_user_item_id: alicePet }]);
    });
  });

  it("未所持・他人の所持品・異なる種別は配置・装備・更新できない", async () => {
    for (const id of ["-1", bobFurniture, alicePet, aliceCostume]) {
      await expect(asUser(sql, alice, (tx) => tx`insert into public.home_furniture (user_id, slot, user_item_id, x, y)
        values (${alice}, 2, ${id}, 1, 2)`)).rejects.toThrow(/row-level security/);
      await expect(asUser(sql, alice, (tx) => tx`update public.home_furniture set user_item_id = ${id}`)).rejects.toThrow(/row-level security/);
    }
    for (const id of ["-1", bobCostume, aliceFurniture, alicePet]) {
      await expect(asUser(sql, alice, (tx) => tx`update public.pet_costumes set costume_user_item_id = ${id}`)).rejects.toThrow(/row-level security/);
      await expect(asUser(sql, alice, async (tx) => {
        await tx`delete from public.pet_costumes`;
        await tx`insert into public.pet_costumes values (${alice}, ${alicePet}, ${id})`;
      })).rejects.toThrow(/row-level security/);
    }
    for (const id of ["-1", bobPet, aliceFurniture, aliceCostume]) {
      await expect(asUser(sql, alice, (tx) => tx`update public.pet_costumes set pet_user_item_id = ${id}`)).rejects.toThrow(/row-level security/);
      await expect(asUser(sql, alice, (tx) => tx`insert into public.pet_costumes values (${alice}, ${id}, ${spareCostume})`)).rejects.toThrow(/row-level security/);
    }
  });

  it("他人の行の作成・所有者変更・更新・削除を拒否する", async () => {
    await expect(asUser(sql, alice, (tx) => tx`insert into public.home_furniture values (${bob}, 2, ${bobFurniture}, 1, 2)`)).rejects.toThrow(/row-level security/);
    await expect(asUser(sql, alice, (tx) => tx`insert into public.pet_costumes values (${bob}, ${bobPet}, ${bobCostume})`)).rejects.toThrow(/row-level security/);
    await expect(asUser(sql, alice, (tx) => tx`update public.home_furniture set user_id = ${bob}`)).rejects.toThrow(/row-level security/);
    await expect(asUser(sql, alice, (tx) => tx`update public.pet_costumes set user_id = ${bob}`)).rejects.toThrow(/row-level security/);
    await asUser(sql, alice, async (tx) => {
      expect(await tx`update public.home_furniture set x = 8 where user_id = ${bob} returning slot`).toHaveLength(0);
      expect(await tx`delete from public.home_furniture where user_id = ${bob} returning slot`).toHaveLength(0);
      expect(await tx`update public.pet_costumes set costume_user_item_id = ${spareCostume} where user_id = ${bob} returning user_id`).toHaveLength(0);
      expect(await tx`delete from public.pet_costumes where user_id = ${bob} returning user_id`).toHaveLength(0);
    });
    await expect(asRole(sql, "anon", (tx) => tx`insert into public.home_furniture values (${alice}, 2, ${spareFurniture}, 1, 2)`)).rejects.toThrow(/permission denied/);
    await expect(asRole(sql, "anon", (tx) => tx`insert into public.pet_costumes values (${alice}, ${alicePet}, ${spareCostume})`)).rejects.toThrow(/permission denied/);
  });

  it("DB の設定と単体テストの設定が一致し、両軸の範囲外を拒否する", async () => {
    expect(await sql`select lower(public.home_coordinate_range()) as min, upper(public.home_coordinate_range()) - 1 as max,
      lower(public.home_slot_range()) as first, upper(public.home_slot_range()) - 1 as slots`).toEqual([
      { min: HOME_COORDINATE_MIN, max: HOME_COORDINATE_MAX, first: 1, slots: HOME_FURNITURE_MAX },
    ]);
    for (const outside of [HOME_COORDINATE_MIN - 1, HOME_COORDINATE_MAX + 1]) {
      await expect(asUser(sql, alice, (tx) => tx`insert into public.home_furniture values (${alice}, 2, ${spareFurniture}, ${outside}, 0)`)).rejects.toThrow(/check constraint/);
      await expect(asUser(sql, alice, (tx) => tx`insert into public.home_furniture values (${alice}, 2, ${spareFurniture}, 0, ${outside})`)).rejects.toThrow(/check constraint/);
      await expect(asUser(sql, alice, (tx) => tx`update public.home_furniture set x = ${outside}`)).rejects.toThrow(/check constraint/);
      await expect(asUser(sql, alice, (tx) => tx`update public.home_furniture set y = ${outside}`)).rejects.toThrow(/check constraint/);
    }
  });

  it("配置枠は上限まで使え、範囲外・同じ枠・同一の所持品の使い回しを拒否する", async () => {
    // 枠は大小で分かれる（Issue #300）。小さい枠は仮の家具、大きい枠は大きい家具 6 種で埋める
    const ids = [spareFurniture];
    for (let i = 3; i <= FURNITURE_SIZES.small.lastSlot; i++) ids.push(await grant(alice, "furniture_01"));
    for (const f of FURNITURE_KINDS.filter((k) => k.size === "large")) ids.push(await grant(alice, `furniture_${f.kind}_ume`));
    await asUser(sql, alice, async (tx) => {
      for (const [index, id] of ids.entries()) {
        await tx`insert into public.home_furniture values (${alice}, ${index + 2}, ${id}, 0, 0)`;
      }
      expect(await tx`select * from public.home_furniture`).toHaveLength(HOME_FURNITURE_MAX);
    });
    for (const slot of [0, HOME_FURNITURE_MAX + 1]) {
      await expect(asUser(sql, alice, (tx) => tx`insert into public.home_furniture values (${alice}, ${slot}, ${spareFurniture}, 0, 0)`)).rejects.toThrow(/check constraint/);
      await expect(asUser(sql, alice, (tx) => tx`update public.home_furniture set slot = ${slot}`)).rejects.toThrow(/check constraint/);
    }
    await expect(asUser(sql, alice, (tx) => tx`insert into public.home_furniture values (${alice}, 1, ${spareFurniture}, 0, 0)`)).rejects.toThrow(/unique constraint/);
    await expect(asUser(sql, alice, (tx) => tx`insert into public.home_furniture values (${alice}, 2, ${aliceFurniture}, 0, 0)`)).rejects.toThrow(/unique constraint/);
    const secondPet = await grant(alice, "pet_02");
    await expect(asUser(sql, alice, (tx) => tx`insert into public.pet_costumes values (${alice}, ${secondPet}, ${aliceCostume})`)).rejects.toThrow(/unique constraint/);
  });

  it("所持品の削除とアカウントの削除で配置・装備も消える", async () => {
    const user = randomUUID();
    await sql`insert into auth.users (id) values (${user})`;
    const furniture = await grant(user, "furniture_01");
    const pet = await grant(user, "pet_01");
    const costume = await grant(user, "costume_01");
    await sql`insert into public.home_furniture values (${user}, 1, ${furniture}, 0, 0)`;
    await sql`insert into public.pet_costumes values (${user}, ${pet}, ${costume})`;
    await sql`delete from public.user_items where id in (${furniture}, ${costume})`;
    expect(await sql`select * from public.home_furniture where user_id = ${user}`).toHaveLength(0);
    expect(await sql`select * from public.pet_costumes where user_id = ${user}`).toHaveLength(0);
    const nextFurniture = await grant(user, "furniture_02");
    const nextCostume = await grant(user, "costume_02");
    await sql`insert into public.home_furniture values (${user}, 1, ${nextFurniture}, 0, 0)`;
    await sql`insert into public.pet_costumes values (${user}, ${pet}, ${nextCostume})`;
    await sql`delete from auth.users where id = ${user}`;
    expect(await sql`select * from public.home_furniture where user_id = ${user}`).toHaveLength(0);
    expect(await sql`select * from public.pet_costumes where user_id = ${user}`).toHaveLength(0);
  });
});
