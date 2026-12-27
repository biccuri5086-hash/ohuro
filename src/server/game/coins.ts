import "server-only";
import type postgres from "postgres";

// コインの付与をサーバー側で確定する（Issue #162・#271。禁止事項 9: クライアントだけでのコイン確定の禁止）。
// アプリの入浴の完了では、DB の関数 public.record_bath_finish が完了の記録と同時に付与する。ここは、サーバーから付与するときの入口。
// どちらも DB の関数 public.award_bath_finish_coins（service_role だけが実行できる）を通るので、二重には付かない。
// 量・冪等キーは DB が決め、クライアントからも、この関数からも渡さない。

export type AwardResult = { ledgerId: string; amount: number };

type LedgerRow = { id: string; amount: number; created_at: Date };

/**
 * 入浴の完了の自己申告に対するコインを付与する。1 日（日本時間の朝 4 時区切り【仮】）に 1 回だけ付与し、
 * 2 回目以降（同じ日の別の記録も含む）は何も増やさず、その日の最初の台帳の行を返す。
 * 完了していない記録・他人の記録・存在しない記録は DB が拒否する（例外）。
 */
export async function awardBathFinishCoins(
  sql: postgres.Sql,
  input: { userId: string; bathRecordId: number | string | bigint },
): Promise<AwardResult> {
  const [row] = await sql<LedgerRow[]>`
    select * from public.award_bath_finish_coins(${input.userId}::uuid, ${String(input.bathRecordId)}::bigint)`;
  if (!row) throw new Error("award_bath_finish_coins returned no row");
  return { ledgerId: String(row.id), amount: row.amount };
}

/** 台帳の合計（サーバー専用の読み取り） */
export async function getCoinBalance(sql: postgres.Sql, userId: string): Promise<number> {
  const [row] = await sql<{ balance: string }[]>`select public.coin_balance(${userId}::uuid)::text as balance`;
  return Number(row?.balance ?? 0);
}
