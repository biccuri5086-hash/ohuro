// DB 結合テストの共通処理。
// TEST_DATABASE_URL（スーパーユーザー権限の接続先）に使い捨てのデータベースを作り、
// Supabase と同じロール（anon / authenticated / service_role）を用意してマイグレーションを適用する。
// 本番・開発の Supabase には接続しない（TEST_DATABASE_URL に localhost / 127.0.0.1 以外は拒否）。
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import postgres from "postgres";

export type Sql = postgres.Sql;

function adminUrl(): URL {
  const raw = process.env.TEST_DATABASE_URL;
  if (!raw) {
    throw new Error("TEST_DATABASE_URL が未設定です（例: postgres://ohuro_dev:ohuro_dev@127.0.0.1:5432/postgres）");
  }
  const url = new URL(raw);
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname)) {
    throw new Error("DB テストはローカルの PostgreSQL にのみ接続できます");
  }
  return url;
}

const MIGRATIONS_DIR = join(process.cwd(), "supabase", "migrations");
const AUTH_STUB_FILE = join(process.cwd(), "tests", "db", "auth-stub.sql");

/**
 * stopBefore を渡すと、そのファイル名から後のマイグレーションを適用せずに止める（適用前から居る利用者の埋め戻しの確認用）。
 * 残りは applyRest で適用する。
 * omitMigrations は、最後まで適用しないマイグレーションのファイル名（本番への適用前の DB を再現する）
 */
export async function createTestDatabase(
  opts: { stopBefore?: string; omitMigrations?: string[] } = {},
): Promise<{ sql: Sql; url: string; drop: () => Promise<void>; applyRest: () => Promise<void> }> {
  const admin = adminUrl();
  const name = `ohuro_test_${randomBytes(6).toString("hex")}`;
  const root = postgres(admin.toString(), { max: 1, onnotice: () => {} });
  await root.unsafe(`create database ${name}`);
  // Supabase の標準ロールを再現（クラスタ共通。既にあれば作らない）
  for (const [role, attrs] of [
    ["anon", "nologin noinherit"],
    ["authenticated", "nologin noinherit"],
    ["service_role", "nologin noinherit bypassrls"],
  ] as const) {
    const exists = await root`select 1 from pg_roles where rolname = ${role}`;
    if (exists.length === 0) await root.unsafe(`create role ${role} ${attrs}`);
  }
  await root.end();

  const dbUrl = new URL(admin.toString());
  dbUrl.pathname = `/${name}`;
  const sql = postgres(dbUrl.toString(), { max: 4, onnotice: () => {} });
  // Supabase Auth の最小限の再現（auth.users と auth.uid()）。テスト専用で、マイグレーションには含めない
  await sql.unsafe(readFileSync(AUTH_STUB_FILE, "utf8"));
  const { stopBefore, omitMigrations = [] } = opts;
  const all = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
  for (const f of omitMigrations) if (!all.includes(f)) throw new Error(`マイグレーション ${f} がありません`);
  const files = all.filter((f) => !omitMigrations.includes(f));
  if (stopBefore && !files.includes(stopBefore)) throw new Error(`マイグレーションが見つかりません: ${stopBefore}`);
  const apply = async (targets: string[]) => {
    for (const file of targets) await sql.unsafe(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
  };
  await apply(files.filter((f) => !stopBefore || f < stopBefore));
  const applyRest = () => apply(files.filter((f) => stopBefore && f >= stopBefore));

  const drop = async () => {
    await sql.end();
    const r = postgres(admin.toString(), { max: 1, onnotice: () => {} });
    await r.unsafe(`drop database if exists ${name} with (force)`);
    await r.end();
  };
  return { sql, url: dbUrl.toString(), drop, applyRest };
}

/** 指定ロールに切り替えて実行し、トランザクションを必ず巻き戻す */
export async function asRole<T>(sql: Sql, role: "anon" | "authenticated" | "service_role", fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  let result: T | undefined;
  let error: unknown;
  await sql
    .begin(async (tx) => {
      await tx.unsafe(`set local role ${role}`);
      try {
        result = await fn(tx);
      } catch (e) {
        error = e;
      }
      throw new RollbackSignal();
    })
    .catch((e) => {
      if (!(e instanceof RollbackSignal)) throw e;
    });
  if (error) throw error;
  return result as T;
}

/**
 * ログインした利用者として実行する（ロール authenticated と、JWT の sub を設定）。トランザクションは必ず巻き戻す。
 * userId を null にすると、ロールは authenticated のまま利用者が分からない状態を再現する。
 */
export async function asUser<T>(sql: Sql, userId: string | null, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return asRole(sql, "authenticated", async (tx) => {
    await tx`select set_config('request.jwt.claim.sub', ${userId ?? ""}, true)`;
    return fn(tx);
  });
}

class RollbackSignal extends Error {}

/**
 * お湯わらしの好感度を、その段階の始まりの値にする（管理者の接続。Issue #346）。
 * 好感度の段階でレベル上限が決まる（D-339-1）ので、Lv10 より先の節目を確かめるテストの準備に使う。
 * 好感度は下がらないので、いまより低い段階は指定できない（トリガーが拒否する）
 */
export async function setAffectionStage(db: Sql, userId: string, itemId: string, stage: number): Promise<void> {
  await db`insert into public.pet_affection (user_id, item_id, points)
    values (${userId}, ${itemId}, (select s.stage_thresholds[${stage}::int] from public.pet_affection_settings() s))
    on conflict (user_id, item_id) do update set points = excluded.points`;
}

/**
 * 使い捨てのテスト DB の中でだけ、好感度の段階ごとのレベル上限を差し替えて実行し、元に戻す（Issue #346）。
 * いまの上限（最大 Lv50【仮】）の先にある節目（Lv50〜95）の費用と巻き戻しを、今の関数のままで確かめるために使う
 */
export async function withLevelCaps(db: Sql, caps: readonly number[], fn: () => Promise<void>): Promise<void> {
  const [original] = await db`select pg_get_functiondef('public.pet_affection_reward_settings()'::regprocedure) as def`;
  const [current] = await db`select * from public.pet_affection_reward_settings()`;
  const literal = (values: readonly (number | string)[], quote = false) =>
    `array[${values.map((v) => (quote ? `'${String(v).replace(/'/g, "''")}'` : String(Number(v)))).join(", ")}]`;
  await db.unsafe(`create or replace function public.pet_affection_reward_settings(
      out level_caps integer[], out call_name_stage integer, out voice_stages integer[], out emote_stages integer[],
      out title_stages integer[], out title_ids text[], out call_name_max_length integer)
    language sql immutable set search_path = '' as $$
      select ${literal(caps)}, ${Number(current!.call_name_stage)}, ${literal(current!.voice_stages)}, ${literal(current!.emote_stages)},
             ${literal(current!.title_stages)}, ${literal(current!.title_ids, true)}::text[], ${Number(current!.call_name_max_length)}
    $$`);
  try {
    await fn();
  } finally {
    await db.unsafe(String(original!.def));
  }
}
