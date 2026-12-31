// アプリのコインの表示（Issue #271）。画面に依存しない処理だけを置く。
//  - 量は DB の台帳・残高から読んだ値だけを使う。ここに報酬の量を書かない（付いていないコインを「もらった」と出さないため）

/** DB から届いたコインの数（bigint は文字列で届くこともある）を整数にする。読めない値は null */
export function parseCoinValue(raw: unknown): number | null {
  if (typeof raw !== "number" && (typeof raw !== "string" || !/^-?\d+$/.test(raw))) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

/** 3 桁ごとに区切る（例: 12000 → "12,000"）。端末の言語の設定に左右されない */
export function formatCoins(value: number): string {
  return String(value).replace(/\B(?=(\d{3})+$)/g, ",");
}

/**
 * 入浴の完了の後に出す文。amount は、その記録に付いた台帳の行の合計（行が無ければ null）。
 * photoBonus・onTimeBonus はそのうちの撮影ボーナス（Issue #284）・時間通りボーナス（Issue #344・D-337-1）の量（無ければ null）。
 * ボーナスは合計の文の中に「うち」として入れ、別の行で量を出さない（合計と足して多く読み違えないため）
 */
export function earnedCoinsMessage(amount: number | null, photoBonus: number | null = null, onTimeBonus: number | null = null): string {
  if (amount === null || amount <= 0) return "この入浴に付いたコインはありません。入浴のコインは 1 日 1 回分までです。";
  const parts: string[] = [];
  if (photoBonus !== null && photoBonus > 0) parts.push(`撮影ボーナス ${formatCoins(photoBonus)}`);
  if (onTimeBonus !== null && onTimeBonus > 0) parts.push(`時間通りボーナス ${formatCoins(onTimeBonus)}`);
  const detail = parts.length > 0 ? `（うち${parts.join("・")}）` : "";
  return `この入浴で ${formatCoins(amount)} コインをもらいました${detail}。`;
}

/** 台帳の理由「撮影ボーナス」（サーバー側の設定値 COIN_REASON_PHOTO_BONUS と同じ値。一致は tests/unit/app-coins.test.ts で確かめる） */
export const PHOTO_BONUS_REASON = "photo_bonus";

/** 台帳の理由「時間通りボーナス」（サーバー側の設定値 COIN_REASON_ON_TIME_BONUS と同じ値。一致は tests/unit/app-rewards.test.ts で確かめる） */
export const ON_TIME_BONUS_REASON = "on_time_bonus";

/**
 * 1 つの入浴の記録に付いた台帳の行から、上の文を作る。読めない量があれば null（少ない合計を出さない）。
 * 合計は理由に関係なく全部の行を足し、内訳（撮影ボーナス・時間通りボーナス）はその理由の行の量だけを出す。
 * 時間通りかどうかの判定と量は DB（public.record_bath_finish）が決める。ここでは行があるかを見るだけ
 */
export function earnedCoinsMessageFromLedger(rows: readonly { amount: unknown; reason: unknown }[]): string | null {
  let total: number | null = null;
  let photoBonus: number | null = null;
  let onTimeBonus: number | null = null;
  for (const row of rows) {
    const value = parseCoinValue(row.amount);
    if (value === null) return null;
    total = (total ?? 0) + value;
    if (row.reason === PHOTO_BONUS_REASON) photoBonus = (photoBonus ?? 0) + value;
    if (row.reason === ON_TIME_BONUS_REASON) onTimeBonus = (onTimeBonus ?? 0) + value;
  }
  return earnedCoinsMessage(total, photoBonus, onTimeBonus);
}
