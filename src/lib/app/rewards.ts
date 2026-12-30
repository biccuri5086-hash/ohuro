// アプリのごほうびの表示（Issue #344・D-337-1・D-337-2）。画面に依存しない処理と、画面に出す文言だけを置く。
//  - 時間通りボーナス: 量の文は ./coins.ts の earnedCoinsMessageFromLedger が「この入浴で N コイン（うち時間通りボーナス M）」の
//    内訳として出す（合計とは別の行で量を出さない）。付いていない日は内訳を出さない。
//    判定（予定から何分後までか・予定の変更の時刻）と量は DB（public.record_bath_finish の中）が決める。ここでは計算・判定しない
//  - 月のスタンプカード: DB の関数 public.my_monthly_stamp_card の結果（今月の回数・節目ごとに付いたか・その量）を出すだけ。
//    回数・節目・量はここに書かない（DB の public.monthly_stamp_settings の 1 か所で決める）。
//    量は届いた節目（awarded が true）の分だけ出す。まだ届いていない節目の量・次の節目は出さない（相談役の回答 2026-12-30）
//  - 文言は下の REWARD_TEXT の 1 か所にまとめる。責めない・急がせない・効果を断定しない（beh-ethics-checker の基準 1・3・5）。
//    付かなかった日の文（「遅れた」など）や、月末までの日数・次の節目までの回数は作らない
import { formatCoins, parseCoinValue } from "./coins";

/** 台帳の理由「時間通りボーナス」（定義は ./coins.ts の 1 か所） */
export { ON_TIME_BONUS_REASON } from "./coins";

/** ごほうびの表示の文言（この 1 か所だけで決める） */
export const REWARD_TEXT = {
  /** スタンプカードの見出し */
  stampCardTitle: "今月のスタンプカード",
  /** 今月の回数。count は DB が数えた、今月に入浴した日の数 */
  stampCount: (count: number) => `今月 ${count} 回`,
  /** 届いた節目のスタンプ（見た目）。threshold・amount は DB が返した節目の回数と、その節目で付いたコインの量 */
  stampReached: (threshold: number, amount: number) => `${threshold} 回 ✓ ${formatCoins(amount)} コイン`,
  /** 届いた節目のスタンプの読み上げ（「✓」は読み上げで分かりにくいため、言葉にする） */
  stampReachedSpoken: (threshold: number, amount: number) => `${threshold} 回のスタンプで ${formatCoins(amount)} コイン`,
  /** スタンプカードを読めなかったとき（入浴の操作は止めない） */
  stampCardFailed: "スタンプカードの表示を更新できませんでした。入浴の記録はそのまま使えます。",
  /** スタンプカードを読み直すボタン */
  stampCardReload: "スタンプカードを読み直す",
} as const;

/** 月のスタンプカードの表示に使う値（DB の結果をそのまま写す） */
export type MonthlyStampCard = {
  /** 今月に入浴した日の数（DB が数えた値） */
  count: number;
  /** コインが付いた節目（DB の awarded が true の行の threshold と amount。小さい順）。届いていない節目は入れない */
  reached: { threshold: number; amount: number }[];
};

/**
 * DB の関数 my_monthly_stamp_card の結果（節目ごとに 1 行: month, bath_count, threshold, amount, awarded）を読む。
 * 回数・節目・付いたかは DB の値をそのまま使い、アプリで数えたり判定したりしない。形が読めなければ null
 */
export function parseMonthlyStampCard(raw: unknown): MonthlyStampCard | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  let count: number | null = null;
  const reached: { threshold: number; amount: number }[] = [];
  for (const row of raw as unknown[]) {
    if (typeof row !== "object" || row === null) return null;
    const r = row as Record<string, unknown>;
    const rowCount = parseCoinValue(r.bath_count);
    const threshold = parseCoinValue(r.threshold);
    const amount = parseCoinValue(r.amount);
    if (rowCount === null || rowCount < 0 || threshold === null || typeof r.awarded !== "boolean") return null;
    if (amount === null || amount < 0) return null; // 量が読めないなら、少ない量や 0 を出さない
    if (count !== null && count !== rowCount) return null; // 全行同じ値のはず。食い違うなら出さない
    count = rowCount;
    if (r.awarded) reached.push({ threshold, amount });
  }
  reached.sort((a, b) => a.threshold - b.threshold);
  return count === null ? null : { count, reached };
}

/** スタンプカードに出す行（見出し・今月の回数・届いた節目のスタンプとその量）と、カード全体の読み上げの文。急がせる表示（残りの日数・次の節目まで・届いていない節目の量）は作らない */
export function monthlyStampLines(card: MonthlyStampCard): { title: string; count: string; stamps: string[]; spoken: string } {
  const title = REWARD_TEXT.stampCardTitle;
  const count = REWARD_TEXT.stampCount(card.count);
  return {
    title,
    count,
    stamps: card.reached.map((r) => REWARD_TEXT.stampReached(r.threshold, r.amount)),
    spoken: [title, count, ...card.reached.map((r) => REWARD_TEXT.stampReachedSpoken(r.threshold, r.amount))].join("、"),
  };
}
