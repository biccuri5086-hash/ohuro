import "server-only";
import type postgres from "postgres";
import { bathFinishIdempotencyKey, COIN_REASON_BATH_FINISH, COIN_REWARD_BATH_FINISH } from "@/lib/game/coins";

// コインの付与をサーバー側で確定する（Issue #162。禁止事項 9: クライアントだけでのコイン確定の禁止）。
// DB の関数 public.award_coins は service_role だけが実行できる。この関数は service_role の接続（sql）でだけ呼ぶ。
// 付与量は設定値【仮】から決め、クライアントから受け取らない。

export type AwardResult = { ledgerId: string; amount: number };

type LedgerRow = { id: string; amount: number; created_at: Date };

/**
 * 入浴の完了の自己申告に対するコインを付与する。同じ入浴の記録には 1 回だけ付与し、2 回目以降は何も増やさず、最初の台帳の行を返す。
 * 完了していない記録・他人の記録・存在しない記録は DB が拒否する（例外）。
 */
export async function awardBathFinishCoins(
  sql: postgres.Sql,
  input: { userId: string; bathRecordId: number | string | bigint },
): Promise<AwardResult> {
  const key = bathFinishIdempotencyKey(input.bathRecordId);
  const [row] = await sql<LedgerRow[]>`
    select * from public.award_coins(${input.userId}::uuid, ${COIN_REWARD_BATH_FINISH}, ${COIN_REASON_BATH_FINISH}, ${key}, ${String(input.bathRecordId)}::bigint)`;
  if (!row) throw new Error("award_coins returned no row");
  return { ledgerId: String(row.id), amount: row.amount };
}

/** 台帳の合計（サーバー専用の読み取り） */
export async function getCoinBalance(sql: postgres.Sql, userId: string): Promise<number> {
  const [row] = await sql<{ balance: string }[]>`select public.coin_balance(${userId}::uuid)::text as balance`;
  return Number(row?.balance ?? 0);
}
