import "server-only";
import type postgres from "postgres";
import { type GachaPullCount, isValidGachaIdempotencyKey } from "@/lib/game/gacha";

// 無料ガチャの抽選・交換・天井をサーバー側で確定する（Issue #164・#382。禁止事項 10: クライアントだけでのガチャ抽選の禁止）。
// DB の関数は service_role だけが実行できる。これらは service_role の接続（sql）でだけ呼ぶ。userId はサーバーが認証から決める。
// 費用・率・出る数は DB が決め、クライアントから受け取らない。抽選・消費・付与・記録は DB が 1 トランザクションで行う。

export type GachaPullItem = { position: number; itemId: string; stars: number; duplicate: boolean; shards: number };
export type GachaStatus = { shards: number; totalPulls: number; pityClaimsAvailable: number; pullsUntilNextClaim: number };

type PullItemRow = { position: number; item_id: string; stars: number; duplicate: boolean; shards: number };

function assertKey(key: string): void {
  if (!isValidGachaIdempotencyKey(key)) throw new Error("invalid idempotency key");
}

/**
 * ガチャを引く（count は 1 回か 10 連）。同じ idempotencyKey の 2 回目以降は、何も消費せず最初の結果を返す。
 * コイン不足・キーの形が不正なときは例外（DB 側でも拒否する）。
 */
export async function pullGacha(
  sql: postgres.Sql,
  input: { userId: string; count: GachaPullCount; idempotencyKey: string },
): Promise<GachaPullItem[]> {
  assertKey(input.idempotencyKey);
  const rows = await sql<PullItemRow[]>`
    select * from public.pull_gacha(${input.userId}::uuid, ${input.count}, ${input.idempotencyKey})`;
  if (rows.length === 0) throw new Error("pull_gacha returned no row");
  return rows.map((r) => ({ position: r.position, itemId: r.item_id, stars: r.stars, duplicate: r.duplicate, shards: r.shards }));
}

/** かけらで装飾か衣装と交換する */
export async function exchangeGachaItem(
  sql: postgres.Sql,
  input: { userId: string; itemId: string; idempotencyKey: string },
): Promise<{ itemId: string; shardsSpent: number }> {
  assertKey(input.idempotencyKey);
  const [row] = await sql<{ item_id: string; shards_spent: number }[]>`
    select * from public.exchange_gacha_item(${input.userId}::uuid, ${input.itemId}, ${input.idempotencyKey})`;
  if (!row) throw new Error("exchange_gacha_item returned no row");
  return { itemId: row.item_id, shardsSpent: row.shards_spent };
}

/** 天井で、★3 のお湯わらし 1 体か装飾 1 点を選んで受け取る */
export async function claimGachaPity(
  sql: postgres.Sql,
  input: { userId: string; itemId: string; idempotencyKey: string },
): Promise<{ itemId: string }> {
  assertKey(input.idempotencyKey);
  const [row] = await sql<{ item_id: string }[]>`
    select * from public.claim_gacha_pity(${input.userId}::uuid, ${input.itemId}, ${input.idempotencyKey})`;
  if (!row) throw new Error("claim_gacha_pity returned no row");
  return { itemId: row.item_id };
}

/** かけらの数と天井の状態 */
export async function getGachaStatus(sql: postgres.Sql, userId: string): Promise<GachaStatus> {
  const [row] = await sql<{ shards: string; total_pulls: string; pity_claims_available: string; pulls_until_next_claim: string }[]>`
    select * from public.gacha_status(${userId}::uuid)`;
  if (!row) throw new Error("gacha_status returned no row");
  return {
    shards: Number(row.shards),
    totalPulls: Number(row.total_pulls),
    pityClaimsAvailable: Number(row.pity_claims_available),
    pullsUntilNextClaim: Number(row.pulls_until_next_claim),
  };
}
