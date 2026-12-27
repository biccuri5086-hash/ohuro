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

/** 入浴の完了の後に出す文。amount は、その記録に付いた台帳の行の合計（行が無ければ null）、photoBonus はそのうちの撮影ボーナス（無ければ null。Issue #284） */
export function earnedCoinsMessage(amount: number | null, photoBonus: number | null = null): string {
  if (amount === null || amount <= 0) return "この入浴に付いたコインはありません。入浴のコインは 1 日 1 回分までです。";
  const detail = photoBonus !== null && photoBonus > 0 ? `（うち撮影ボーナス ${formatCoins(photoBonus)}）` : "";
  return `この入浴で ${formatCoins(amount)} コインをもらいました${detail}。`;
}

/** 台帳の理由「撮影ボーナス」（src/lib/game/coins.ts の COIN_REASON_PHOTO_BONUS と同じ値。一致は tests/unit/app-coins.test.ts で確かめる） */
export const PHOTO_BONUS_REASON = "photo_bonus";

/** 1 つの入浴の記録に付いた台帳の行から、上の文を作る。読めない量があれば null（少ない合計を出さない） */
export function earnedCoinsMessageFromLedger(rows: { amount: unknown; reason: unknown }[]): string | null {
  let total: number | null = null;
  let bonus: number | null = null;
  for (const row of rows) {
    const value = parseCoinValue(row.amount);
    if (value === null) return null;
    total = (total ?? 0) + value;
    if (row.reason === PHOTO_BONUS_REASON) bonus = (bonus ?? 0) + value;
  }
  return earnedCoinsMessage(total, bonus);
}
