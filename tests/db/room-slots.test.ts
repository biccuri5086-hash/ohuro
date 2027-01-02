import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FURNITURE_ITEMS } from "@/lib/game/furniture";
import { GACHA_DECORATIONS } from "@/lib/game/gacha";
import { ROOM_SLOTS } from "@/lib/game/room";
import { asRole, asUser, createTestDatabase, type Sql } from "./helpers";

let sql: Sql;
let drop: () => Promise<void>;

async function newUser(): Promise<string> {
  const id = randomUUID();
  await sql`insert into auth.users (id) values (${id})`;
  return id;
}

const grant = (user: string, item: string) => sql`select id from public.grant_item(${user}, ${item}, 'grant')`;

/** 関数は 1 回ごとにトランザクションを確定させる（asUser は巻き戻すので、結果を残したいときはこちら） */
async function run<T>(user: string | null, fn: (tx: import("postgres").TransactionSql) => Promise<T>): Promise<T> {
  return sql.begin(async (tx) => {
    await tx.unsafe("set local role authenticated");
    await tx`select set_config('request.jwt.claim.sub', ${user ?? ""}, true)`;
    return fn(tx);
  }) as Promise<T>;
}

const place = (user: string, slot: string, item: string) => run(user, (tx) => tx`select * from public.place_room_item(${slot}, ${item})`);
const remove = (user: string, slot: string) =>
  run(user, async (tx) => (await tx`select public.remove_room_item(${slot}) as removed`)[0]!.removed as boolean);
const placed = async (user: string) =>
  sql`select p.slot, u.item_id from public.room_placements p join public.user_items u on u.id = p.user_item_id
    where p.user_id = ${user} order by p.slot`;

beforeAll(async () => {
  ({ sql, drop } = await createTestDatabase());
});

afterAll(async () => { await drop?.(); });

describe("部屋の枠の設定（受け入れ条件 1・5・6）", () => {
  it("枠は大きい 8・小物 3・背景 1 で、画面の写しと同じ", async () => {
    const rows = await sql`select slot, slot_type from public.room_slots`;
    expect(rows.map((r) => `${r.slot}:${r.slot_type}`).sort()).toEqual(ROOM_SLOTS.map((s) => `${s.slot}:${s.type}`).sort());
    expect(rows.filter((r) => r.slot_type === "komono")).toHaveLength(3);
    expect(rows.filter((r) => r.slot_type === "haikei")).toHaveLength(1);
    expect(rows.filter((r) => !["komono", "haikei"].includes(r.slot_type as string))).toHaveLength(8);
  });

  it("お店の 12 品とガチャの装飾 54 点だけが、決まった種類の枠に置ける（D-392-1）", async () => {
    const rows = await sql`select item_id, slot_type from public.room_item_types`;
    const map = Object.fromEntries(rows.map((r) => [r.item_id, r.slot_type]));
    expect(rows.map((r) => r.item_id).sort()).toEqual([...FURNITURE_ITEMS.map((f) => f.id), ...GACHA_DECORATIONS.map((d) => d.id)].sort());
    expect(Object.fromEntries(FURNITURE_ITEMS.map((f) => [f.kind, map[f.id]]))).toEqual({
      rotenburo: "yubune", senmendai: "senmendai", furoisu: "zaisu", rattan_chair: "zaisu", chabudai: "chabudai",
      tansu: "tansu", bookshelf: "tansu", noren: "noren", marumado: "noren", andon: "andon", kago: "komono", hanakazari: "komono",
    });
    for (const d of GACHA_DECORATIONS) expect(map[d.id]).toBe(d.id.split("_").pop());
  });

  it("以前の自由配置の表はそのまま残る", async () => {
    const [row] = await sql`select to_regclass('public.home_furniture') is not null as exists`;
    expect(row!.exists).toBe(true);
  });
});

describe("置く・差し替える・外す（受け入れ条件 1・2）", () => {
  it("お店の家具とガチャの装飾の両方を置け、差し替えと取り外しができる", async () => {
    const user = await newUser();
    await grant(user, "furniture_rotenburo_ume");
    await grant(user, "decor_sakura_yubune");
    await grant(user, "decor_yuzu_haikei");
    await place(user, "yubune", "furniture_rotenburo_ume");
    await place(user, "haikei", "decor_yuzu_haikei");
    await place(user, "yubune", "decor_sakura_yubune");
    expect(await placed(user)).toEqual([
      { slot: "haikei", item_id: "decor_yuzu_haikei" },
      { slot: "yubune", item_id: "decor_sakura_yubune" },
    ]);
    // 同じ内容をもう一度送っても変わらない
    const again = await place(user, "yubune", "decor_sakura_yubune");
    expect(again).toHaveLength(1);
    expect(await placed(user)).toHaveLength(2);
    expect(await remove(user, "yubune")).toBe(true);
    expect(await remove(user, "yubune")).toBe(false);
    expect(await placed(user)).toEqual([{ slot: "haikei", item_id: "decor_yuzu_haikei" }]);
  });

  it("枠に合わない物、置き場所の決まっていない物、無い枠は拒否し、何も変わらない", async () => {
    const user = await newUser();
    for (const item of ["furniture_rotenburo_ume", "furniture_kago_ume", "decor_kingyo_haikei", "furniture_01", "costume_01"]) {
      await grant(user, item);
    }
    for (const [slot, item] of [
      ["tansu", "furniture_rotenburo_ume"], ["yubune", "furniture_kago_ume"], ["komono_1", "furniture_rotenburo_ume"],
      ["yubune", "decor_kingyo_haikei"], ["haikei", "furniture_kago_ume"], ["komono_1", "furniture_01"], ["andon", "costume_01"],
      // お湯わらしや存在しない品目
      ["komono_1", "pet_01"], ["komono_1", "no_such_item"],
    ] as const) {
      await expect(place(user, slot, item)).rejects.toThrow("item does not fit slot");
    }
    await expect(place(user, "komono_4", "furniture_kago_ume")).rejects.toThrow("unknown slot");
    await expect(remove(user, "komono_4")).rejects.toThrow("unknown slot");
    expect(await placed(user)).toEqual([]);
  });

  it("持っていない物は置けない。ほかの人の持ち物は数に入らない", async () => {
    const owner = await newUser();
    const other = await newUser();
    await grant(owner, "furniture_tansu_ume");
    await expect(place(other, "tansu", "furniture_tansu_ume")).rejects.toThrow("item not owned");
    expect(await placed(other)).toEqual([]);
  });

  it("持っている数を超えて複数の枠には置けない。外すと、別の枠に置ける", async () => {
    const user = await newUser();
    await grant(user, "furniture_kago_ume");
    await grant(user, "furniture_kago_ume");
    await place(user, "komono_1", "furniture_kago_ume");
    await place(user, "komono_2", "furniture_kago_ume");
    await expect(place(user, "komono_3", "furniture_kago_ume")).rejects.toThrow("all owned items are placed");
    await remove(user, "komono_1");
    await place(user, "komono_3", "furniture_kago_ume");
    expect((await placed(user)).map((r) => r.slot)).toEqual(["komono_2", "komono_3"]);
  });

  it("同時に置いても、持っている数を超えない", async () => {
    const user = await newUser();
    await grant(user, "furniture_hanakazari_ume");
    await grant(user, "furniture_hanakazari_ume");
    const results = await Promise.allSettled(
      ["komono_1", "komono_2", "komono_3"].map((slot) => place(user, slot, "furniture_hanakazari_ume")),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    for (const r of results) if (r.status === "rejected") expect(String(r.reason)).toContain("all owned items are placed");
    expect(await placed(user)).toHaveLength(2);
  });
});

describe("本人だけが読み書きできる（受け入れ条件 3）", () => {
  it("3 つの表は RLS が有効・強制で、置いた内容は本人だけが読める", async () => {
    const alice = await newUser();
    const bob = await newUser();
    await grant(alice, "furniture_andon_ume");
    await grant(bob, "furniture_andon_ume");
    await place(alice, "andon", "furniture_andon_ume");
    await place(bob, "andon", "furniture_andon_ume");
    const rls = await sql`select relname, relrowsecurity, relforcerowsecurity from pg_class
      where oid in ('public.room_slots'::regclass, 'public.room_item_types'::regclass, 'public.room_placements'::regclass)`;
    expect(rls).toHaveLength(3);
    expect(rls.every((r) => r.relrowsecurity && r.relforcerowsecurity)).toBe(true);
    for (const user of [alice, bob]) {
      expect(await asUser(sql, user, (tx) => tx`select user_id from public.room_placements`)).toEqual([{ user_id: user }]);
    }
    expect(await asUser(sql, null, (tx) => tx`select * from public.room_placements`)).toHaveLength(0);
    // ほかの人の部屋は外せない（自分の枠だけが対象）
    const carol = await newUser();
    expect(await remove(carol, "andon")).toBe(false);
    expect(await placed(alice)).toHaveLength(1);
  });

  it("表への直接の書き込みと、anon・未ログインの操作は拒否する", async () => {
    const user = await newUser();
    const [item] = await grant(user, "furniture_andon_ume");
    for (const write of [
      (tx: import("postgres").TransactionSql) => tx`insert into public.room_placements (user_id, slot, user_item_id) values (${user}, 'andon', ${item!.id})`,
      (tx: import("postgres").TransactionSql) => tx`update public.room_placements set slot = 'noren'`,
      (tx: import("postgres").TransactionSql) => tx`delete from public.room_placements`,
      (tx: import("postgres").TransactionSql) => tx`insert into public.room_item_types values ('furniture_01', 'yubune')`,
      (tx: import("postgres").TransactionSql) => tx`update public.room_slots set slot_type = 'komono'`,
    ]) {
      await expect(asUser(sql, user, write)).rejects.toThrow(/permission denied/);
    }
    await expect(asRole(sql, "anon", (tx) => tx`select * from public.room_placements`)).rejects.toThrow(/permission denied/);
    await expect(asRole(sql, "anon", (tx) => tx`select public.place_room_item('andon', 'furniture_andon_ume')`)).rejects.toThrow(/permission denied/);
    await expect(asRole(sql, "anon", (tx) => tx`select public.remove_room_item('andon')`)).rejects.toThrow(/permission denied/);
    await expect(asUser(sql, null, (tx) => tx`select public.place_room_item('andon', 'furniture_andon_ume')`)).rejects.toThrow("not authenticated");
    await expect(asUser(sql, null, (tx) => tx`select public.remove_room_item('andon')`)).rejects.toThrow("not authenticated");
    const grants = await sql`select p.proname, p.prosecdef, p.proconfig from pg_proc p
      where p.proname in ('place_room_item', 'remove_room_item') order by 1`;
    expect(grants.map((g) => [g.proname, g.prosecdef, g.proconfig])).toEqual([
      ["place_room_item", true, ['search_path=""']],
      ["remove_room_item", true, ['search_path=""']],
    ]);
  });

  it("所持品とアカウントを消すと、部屋の配置も消える", async () => {
    const user = await newUser();
    const [item] = await grant(user, "furniture_andon_ume");
    await grant(user, "furniture_tansu_ume");
    await place(user, "andon", "furniture_andon_ume");
    await place(user, "tansu", "furniture_tansu_ume");
    await sql`delete from public.user_items where id = ${item!.id}`;
    expect((await placed(user)).map((r) => r.slot)).toEqual(["tansu"]);
    await sql`delete from auth.users where id = ${user}`;
    expect(await sql`select * from public.room_placements where user_id = ${user}`).toHaveLength(0);
  });
});
