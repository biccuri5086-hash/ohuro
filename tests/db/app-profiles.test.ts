// アプリ本体のプロフィール（Issue #118）の RLS と権限の検証。
// 「本人は可能 / 他人は不可 / 未ログインは不可」（SECURITY.md 3 章・TEST_PLAN.md）
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asRole, asUser, createTestDatabase, type Sql } from "./helpers";

let sql: Sql;
let drop: () => Promise<void>;
const alice = randomUUID();
const bob = randomUUID();

beforeAll(async () => {
  ({ sql, drop } = await createTestDatabase());
  // Supabase Auth がアカウントを作るのを再現（トリガーでプロフィールが作られる）
  await sql`insert into auth.users (id, email) values (${alice}, ${"alice@example.com"}), (${bob}, ${"bob@example.com"})`;
});
afterAll(async () => {
  await drop?.();
});

describe("public.profiles（Issue #118）", () => {
  it("RLS が有効で、強制もされている", async () => {
    const [row] = await sql`
      select c.relrowsecurity, c.relforcerowsecurity from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = 'profiles'`;
    expect(row).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
  });

  it("アカウントができるとプロフィールが自動で作られ、メールアドレスは持たない", async () => {
    const rows = await sql`select user_id, display_name from public.profiles order by user_id`;
    expect(rows.map((r) => r.user_id).sort()).toEqual([alice, bob].sort());
    expect(rows.every((r) => r.display_name === null)).toBe(true);
    const cols = await sql`
      select column_name from information_schema.columns
      where table_schema = 'public' and table_name = 'profiles'`;
    expect(cols.map((c) => c.column_name).sort()).toEqual(["created_at", "display_name", "updated_at", "user_id"]);
  });

  it("本人は自分のプロフィールだけを読める（他人の行は見えない）", async () => {
    const rows = await asUser(sql, alice, (tx) => tx`select user_id from public.profiles`);
    expect(rows.map((r) => r.user_id)).toEqual([alice]);
  });

  it("本人は表示名を変えられ、更新日時は DB が進める", async () => {
    const result = await asUser(sql, alice, async (tx) => {
      const [before] = await tx`select updated_at from public.profiles where user_id = ${alice}`;
      await tx`select pg_sleep(0.01)`;
      const updated = await tx`update public.profiles set display_name = ${"ありす"} where user_id = ${alice} returning display_name, updated_at`;
      return { before: before!.updated_at as Date, updated };
    });
    expect(result.updated).toHaveLength(1);
    expect(result.updated[0]!.display_name).toBe("ありす");
    expect((result.updated[0]!.updated_at as Date).getTime()).toBeGreaterThan(result.before.getTime());
  });

  it("他人のプロフィールは書き換えられない（0 件になる）", async () => {
    const updated = await asUser(sql, alice, (tx) => tx`update public.profiles set display_name = ${"のっとり"} where user_id = ${bob} returning user_id`);
    expect(updated).toHaveLength(0);
    const [row] = await sql`select display_name from public.profiles where user_id = ${bob}`;
    expect(row!.display_name).toBeNull();
  });

  it("表示名以外の列（user_id・日時）は本人でも書き換えられない", async () => {
    await expect(asUser(sql, alice, (tx) => tx`update public.profiles set user_id = ${bob} where user_id = ${alice}`)).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      asUser(sql, alice, (tx) => tx`update public.profiles set created_at = now() - interval '1 day' where user_id = ${alice}`),
    ).rejects.toThrow(/permission denied/);
  });

  it("本人でもプロフィールを直接作ったり消したりできない", async () => {
    await expect(asUser(sql, alice, (tx) => tx`insert into public.profiles (user_id) values (${randomUUID()})`)).rejects.toThrow(
      /permission denied/,
    );
    await expect(asUser(sql, alice, (tx) => tx`delete from public.profiles where user_id = ${alice}`)).rejects.toThrow(/permission denied/);
  });

  it("表示名は 1〜20 文字（空文字・長すぎる名前は拒否）", async () => {
    await expect(asUser(sql, alice, (tx) => tx`update public.profiles set display_name = ${""} where user_id = ${alice}`)).rejects.toThrow(
      /check constraint/,
    );
    await expect(
      asUser(sql, alice, (tx) => tx`update public.profiles set display_name = ${"あ".repeat(21)} where user_id = ${alice}`),
    ).rejects.toThrow(/check constraint/);
  });

  it("ログインしていない人（anon）は読めない・書けない", async () => {
    await expect(asRole(sql, "anon", (tx) => tx`select * from public.profiles`)).rejects.toThrow(/permission denied/);
    await expect(asRole(sql, "anon", (tx) => tx`update public.profiles set display_name = ${"x"}`)).rejects.toThrow(/permission denied/);
  });

  it("利用者が分からない状態（authenticated だが sub なし）では 1 件も見えない", async () => {
    const rows = await asUser(sql, null, (tx) => tx`select user_id from public.profiles`);
    expect(rows).toHaveLength(0);
  });

  it("ログインした利用者はアカウント作成用の関数を直接呼べない", async () => {
    await expect(asUser(sql, alice, (tx) => tx`select public.handle_new_auth_user()`)).rejects.toThrow(/permission denied|trigger/);
  });

  it("アカウントを消すとプロフィールも消える", async () => {
    const temp = randomUUID();
    await sql`insert into auth.users (id) values (${temp})`;
    expect(await sql`select 1 from public.profiles where user_id = ${temp}`).toHaveLength(1);
    await sql`delete from auth.users where id = ${temp}`;
    expect(await sql`select 1 from public.profiles where user_id = ${temp}`).toHaveLength(0);
  });
});
