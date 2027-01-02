// アイテムのマスタ・所持品・ペットの共通育成レベル（Issue #163）の RLS・権限・付与の規則の検証。
// 「本人は可能 / 他人は不可 / 未ログインは不可」（SECURITY.md 3 章・TEST_PLAN.md）と、書き込みがサーバー側の関数だけであること
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FURNITURE_ITEMS } from "@/lib/game/furniture";
import { GACHA_PETS } from "@/lib/game/pets";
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

describe("public.items・user_items・pet_levels（Issue #163）", () => {
  it("3 つのテーブルすべてで RLS が有効で、強制もされている", async () => {
    const rows = await sql`
      select c.relname, c.relrowsecurity, c.relforcerowsecurity from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname in ('items', 'user_items', 'pet_levels') order by c.relname`;
    expect(rows).toEqual([
      { relname: "items", relrowsecurity: true, relforcerowsecurity: true },
      { relname: "pet_levels", relrowsecurity: true, relforcerowsecurity: true },
      { relname: "user_items", relrowsecurity: true, relforcerowsecurity: true },
    ]);
  });

  it("マスタは、仮の初期アイテム 12 個【仮】（ペット・衣装・家具が 4 個ずつ）と、ゆのすけ（Issue #288）と、お湯わらし 12 体【仮】（Issue #299）と、家具 12 品目【仮】（Issue #300）と、ガチャの衣装 5 着・装飾 48 点【仮】（Issue #382）と、背景 6 点【仮】（Issue #394）", async () => {
    const rows = await sql`select kind, count(*)::int as n from public.items group by kind order by kind`;
    expect(rows).toEqual([
      { kind: "costume", n: 9 },
      { kind: "furniture", n: 70 },
      { kind: "pet", n: 17 },
    ]);
    const named = await sql`select id from public.items where kind = ${"pet"} and id !~ ${"^pet_0[1-4]$"}`;
    expect(named.map((r) => r.id).sort()).toEqual(["pet_yunosuke", ...GACHA_PETS.map((p) => p.id)].sort());
    const furniture = await sql`select id from public.items where kind = ${"furniture"} and id !~ ${"^(furniture_0[1-4]$|decor_)"}`;
    expect(furniture.map((r) => r.id).sort()).toEqual(FURNITURE_ITEMS.map((f) => f.id).sort());
  });

  it("ログインした利用者はマスタを読めるが、書き込めない。未ログイン（anon）は読めない", async () => {
    const rows = await asUser(sql, alice, (tx) => tx`select id from public.items`);
    expect(rows).toHaveLength(96);
    await expect(asUser(sql, alice, (tx) => tx`insert into public.items (id, kind, name, rarity_tier) values (${"x_01"}, ${"pet"}, ${"x"}, 1)`)).rejects.toThrow(
      /permission denied/,
    );
    await expect(asUser(sql, alice, (tx) => tx`update public.items set name = ${"改ざん"}`)).rejects.toThrow(/permission denied/);
    await expect(asUser(sql, alice, (tx) => tx`delete from public.items`)).rejects.toThrow(/permission denied/);
    await expect(asRole(sql, "anon", (tx) => tx`select id from public.items`)).rejects.toThrow(/permission denied/);
  });

  it("マスタの制約: 種別・レア度の枠・識別子の形", async () => {
    await expect(sql`insert into public.items (id, kind, name, rarity_tier) values (${"bad_kind"}, ${"weapon"}, ${"x"}, 1)`).rejects.toThrow();
    await expect(sql`insert into public.items (id, kind, name, rarity_tier) values (${"bad_tier"}, ${"pet"}, ${"x"}, 6)`).rejects.toThrow();
    await expect(sql`insert into public.items (id, kind, name, rarity_tier) values (${"Bad Id"}, ${"pet"}, ${"x"}, 1)`).rejects.toThrow();
  });

  it("付与された所持品は、本人だけが読める（他人・未ログイン・anon は読めない）", async () => {
    // 巻き戻さずに付与する（テストのデータの準備。service_role が呼べることは、下の「付与の関数は…」のテストで確かめる）
    await sql`select public.grant_item(${alice}, ${"pet_01"}, ${"grant"})`;
    await sql`select public.grant_item(${bob}, ${"costume_02"}, ${"gacha"})`;

    const mine = await asUser(sql, alice, (tx) => tx`select user_id, item_id, source from public.user_items order by id`);
    expect(mine).toEqual([
      { user_id: alice, item_id: "pet_yunosuke", source: "starter" }, // 登録のときに全員へ渡す（Issue #288）
      { user_id: alice, item_id: "pet_01", source: "grant" },
    ]);
    const bobs = await asUser(sql, bob, (tx) => tx`select user_id, item_id from public.user_items order by id`);
    expect(bobs).toEqual([
      { user_id: bob, item_id: "pet_yunosuke" },
      { user_id: bob, item_id: "costume_02" },
    ]);
    // 利用者が未特定・anon は読めない
    expect(await asUser(sql, null, (tx) => tx`select 1 from public.user_items`)).toHaveLength(0);
    await expect(asRole(sql, "anon", (tx) => tx`select 1 from public.user_items`)).rejects.toThrow(/permission denied/);
  });

  it("利用者は所持品を直接書き込めない（INSERT・UPDATE・DELETE）。他人の所持品を自分に付けることもできない", async () => {
    await expect(
      asUser(sql, alice, (tx) => tx`insert into public.user_items (user_id, item_id, source) values (${alice}, ${"pet_02"}, ${"grant"})`),
    ).rejects.toThrow(/permission denied/);
    await expect(asUser(sql, alice, (tx) => tx`update public.user_items set item_id = ${"pet_04"}`)).rejects.toThrow(/permission denied/);
    await expect(asUser(sql, alice, (tx) => tx`delete from public.user_items`)).rejects.toThrow(/permission denied/);
  });

  it("付与の関数は service_role だけが実行できる（利用者・anon は呼べない）", async () => {
    await expect(asUser(sql, alice, (tx) => tx`select public.grant_item(${alice}, ${"pet_03"}, ${"grant"})`)).rejects.toThrow(/permission denied/);
    await expect(asUser(sql, alice, (tx) => tx`select public.ensure_pet_level(${alice})`)).rejects.toThrow(/permission denied/);
    await expect(asRole(sql, "anon", (tx) => tx`select public.grant_item(${alice}, ${"pet_03"}, ${"grant"})`)).rejects.toThrow(/permission denied/);
    // service_role は呼べる（呼んだ結果は巻き戻される）
    const row = await asRole(sql, "service_role", (tx) => tx`select public.grant_item(${alice}, ${"pet_03"}, ${"grant"}) as r`);
    expect(row).toHaveLength(1);
  });

  it("存在しないアイテム・不正な入手の経路・欠けた引数は拒否する", async () => {
    await expect(sql`select public.grant_item(${alice}, ${"no_such_item"}, ${"grant"})`).rejects.toThrow(/unknown item/);
    await expect(sql`select public.grant_item(${alice}, ${"pet_01"}, ${"Bad Source!"})`).rejects.toThrow();
    await expect(sql`select public.grant_item(${alice}, ${"pet_01"}, ${""})`).rejects.toThrow();
    await expect(sql`select public.grant_item(null, ${"pet_01"}, ${"grant"})`).rejects.toThrow(/required/);
    await expect(sql`select public.grant_item(${randomUUID()}, ${"pet_01"}, ${"grant"})`).rejects.toThrow(); // 存在しない利用者
  });

  it("同じアイテムの重複所持は、いまは拒否しない（OPEN-4 が未確定のため一意制約をつけていない。確定したら見直す）", async () => {
    await sql`select public.grant_item(${alice}, ${"pet_01"}, ${"grant"})`;
    const rows = await sql`select 1 from public.user_items where user_id = ${alice} and item_id = ${"pet_01"}`;
    expect(rows).toHaveLength(2);
  });

  it("ペットの共通育成レベル: 初期値 1【仮】で作られ、2 回呼んでも増えず、本人だけが読める", async () => {
    const first = await sql`select * from public.ensure_pet_level(${alice})`;
    const second = await sql`select * from public.ensure_pet_level(${alice})`;
    expect(first[0]?.level).toBe(1);
    expect(second[0]?.level).toBe(1);
    expect(await sql`select 1 from public.pet_levels where user_id = ${alice}`).toHaveLength(1);

    expect(await asUser(sql, alice, (tx) => tx`select user_id, level from public.pet_levels`)).toEqual([{ user_id: alice, level: 1 }]);
    expect(await asUser(sql, bob, (tx) => tx`select 1 from public.pet_levels`)).toHaveLength(0); // 他人の行は見えない
    await expect(asRole(sql, "anon", (tx) => tx`select 1 from public.pet_levels`)).rejects.toThrow(/permission denied/);
  });

  it("ペットの共通育成レベルを利用者は直接書き換えられない。下限は 1 で、上限は決めていない（未確定）", async () => {
    await expect(asUser(sql, alice, (tx) => tx`update public.pet_levels set level = 99`)).rejects.toThrow(/permission denied/);
    await expect(asUser(sql, alice, (tx) => tx`insert into public.pet_levels (user_id, level) values (${bob}, 1)`)).rejects.toThrow(/permission denied/);
    await expect(sql`update public.pet_levels set level = 0 where user_id = ${alice}`).rejects.toThrow();
    // 上限は未確定: 大きな値も拒否しない
    await sql`update public.pet_levels set level = 100000 where user_id = ${alice}`;
    await sql`update public.pet_levels set level = 1 where user_id = ${alice}`;
  });

  it("利用者（アカウント）を消すと、所持品とレベルも一緒に消える。マスタは残る", async () => {
    const carol = randomUUID();
    await sql`insert into auth.users (id) values (${carol})`;
    await sql`select public.grant_item(${carol}, ${"furniture_01"}, ${"grant"})`;
    await sql`select public.ensure_pet_level(${carol})`;
    await sql`delete from auth.users where id = ${carol}`;
    expect(await sql`select 1 from public.user_items where user_id = ${carol}`).toHaveLength(0);
    expect(await sql`select 1 from public.pet_levels where user_id = ${carol}`).toHaveLength(0);
    expect(await sql`select 1 from public.items`).toHaveLength(96);
  });
});
