import "server-only";
import type postgres from "postgres";
import { GACHA_COST_COINS, isValidGachaIdempotencyKey } from "@/lib/game/gacha";

// 無料ガチャの抽選をサーバー側で確定する（Issue #164。禁止事項 10: クライアントだけでのガチャ抽選の禁止）。
// DB の関数 public.draw_gacha は service_role だけが実行できる。この関数は service_role の接続（sql）でだけ呼ぶ。
// 消費量は設定値【仮】から決め、クライアントから受け取らない。抽選・消費・付与・履歴は DB が 1 トランザクションで行う。

export type GachaResult = { drawId: string; itemId: string; cost: number };

type DrawRow = { id: string; item_id: string; cost: number };

/**
 * ガチャを 1 回引く。同じ idempotencyKey の 2 回目以降は、何も消費せず最初の結果を返す。
 * コイン不足・排出の表が空・キーの形が不正なときは例外（DB 側でも拒否する）。
 */
export async function drawGacha(sql: postgres.Sql, input: { userId: string; idempotencyKey: string }): Promise<GachaResult> {
  if (!isValidGachaIdempotencyKey(input.idempotencyKey)) throw new Error("invalid idempotency key");
  const [row] = await sql<DrawRow[]>`
    select * from public.draw_gacha(${input.userId}::uuid, ${GACHA_COST_COINS}, ${input.idempotencyKey})`;
  if (!row) throw new Error("draw_gacha returned no row");
  return { drawId: String(row.id), itemId: row.item_id, cost: row.cost };
}
