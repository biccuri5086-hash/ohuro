// アプリのごほうびの表示（Issue #344・D-337-1・D-337-2）。画面に依存しない処理と、画面に出す文言だけを置く。
//  - 時間通りボーナス: その入浴の記録に付いた台帳の行（理由 on_time_bonus）の量を出すだけ。付いていない日は何も出さない。
//    判定（予定から何分後までか・予定の変更の時刻）と量は DB（public.record_bath_finish の中）が決める。ここでは計算・判定しない
//  - 月のスタンプカード: DB の関数 public.my_monthly_stamp_card の結果（今月の回数・節目ごとに付いたか）を出すだけ。
//    回数・節目・量はここに書かない（DB の public.monthly_stamp_settings の 1 か所で決める）
//  - 文言は下の REWARD_TEXT の 1 か所にまとめる。責めない・急がせない・効果を断定しない（beh-ethics-checker の基準 1・3・5）。
//    付かなかった日の文（「遅れた」など）や、月末までの日数・次の節目までの回数は作らない
import { formatCoins, parseCoinValue } from "./coins";

/** 台帳の理由「時間通りボーナス」（サーバー側の設定値 COIN_REASON_ON_TIME_BONUS と同じ値。一致は tests/unit/app-rewards.test.ts で確かめる） */
export const ON_TIME_BONUS_REASON = "on_time_bonus";

/** ごほうびの表示の文言（この 1 か所だけで決める） */
export const REWARD_TEXT = {
  /** 時間通りボーナスが付いた入浴の完了の後に出す文。amount は台帳の行の量 */
  onTimeBonus: (amount: number) => `時間通りボーナス: ${formatCoins(amount)} コイン`,
  /** スタンプカードの見出し */
  stampCardTitle: "今月のスタンプカード",
  /** 今月の回数。count は DB が数えた、今月に入浴した日の数 */
  stampCount: (count: number) => `今月 ${count} 回`,
  /** 届いた節目のスタンプ。threshold は DB が返した節目の回数 */
  stampReached: (threshold: number) => `${threshold} 回 ✓`,
  /** スタンプカードを読めなかったとき（入浴の操作は止めない） */
  stampCardFailed: "スタンプカードの表示を更新できませんでした。入浴の記録はそのまま使えます。",
} as const;

/**
 * 1 つの入浴の記録に付いた台帳の行から、時間通りボーナスの量を取り出す。
 * その行が無い（付かなかった）・量が読めない・0 以下なら null（何も出さない）
 */
export function onTimeBonusFromLedger(rows: readonly { amount: unknown; reason: unknown }[]): number | null {
  let total: number | null = null;
  for (const row of rows) {
    if (row.reason !== ON_TIME_BONUS_REASON) continue;
    const value = parseCoinValue(row.amount);
    if (value === null) return null;
    total = (total ?? 0) + value;
  }
  return total !== null && total > 0 ? total : null;
}

/** 時間通りボーナスの文。付いていない（null）ときは null を返し、画面には何も出さない */
export function onTimeBonusMessageFromLedger(rows: readonly { amount: unknown; reason: unknown }[]): string | null {
  const amount = onTimeBonusFromLedger(rows);
  return amount === null ? null : REWARD_TEXT.onTimeBonus(amount);
}

/** 月のスタンプカードの表示に使う値（DB の結果をそのまま写す） */
export type MonthlyStampCard = {
  /** 今月に入浴した日の数（DB が数えた値） */
  count: number;
  /** コインが付いた節目（DB の awarded が true の行の threshold。小さい順） */
  reached: number[];
};

/**
 * DB の関数 my_monthly_stamp_card の結果（節目ごとに 1 行: month, bath_count, threshold, amount, awarded）を読む。
 * 回数・節目・付いたかは DB の値をそのまま使い、アプリで数えたり判定したりしない。形が読めなければ null
 */
export function parseMonthlyStampCard(raw: unknown): MonthlyStampCard | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  let count: number | null = null;
  const reached: number[] = [];
  for (const row of raw as unknown[]) {
    if (typeof row !== "object" || row === null) return null;
    const r = row as Record<string, unknown>;
    const rowCount = parseCoinValue(r.bath_count);
    const threshold = parseCoinValue(r.threshold);
    if (rowCount === null || rowCount < 0 || threshold === null || typeof r.awarded !== "boolean") return null;
    if (count !== null && count !== rowCount) return null; // 全行同じ値のはず。食い違うなら出さない
    count = rowCount;
    if (r.awarded) reached.push(threshold);
  }
  reached.sort((a, b) => a - b);
  return count === null ? null : { count, reached };
}

/** スタンプカードに出す行（見出し・今月の回数・届いた節目のスタンプ）。急がせる表示（残りの日数・次の節目まで）は作らない */
export function monthlyStampLines(card: MonthlyStampCard): { title: string; count: string; stamps: string[] } {
  return {
    title: REWARD_TEXT.stampCardTitle,
    count: REWARD_TEXT.stampCount(card.count),
    stamps: card.reached.map(REWARD_TEXT.stampReached),
  };
}
