// アプリのコインの表示（Issue #271）。量は DB の台帳から読んだ値だけを使い、ここでは決めない（禁止事項 9）

/** DB から読んだコインの量（数値、または bigint の文字列）を整数にする。読めない値は null */
export function parseCoinAmount(raw: unknown): number | null {
  if (typeof raw !== "number" && (typeof raw !== "string" || !/^-?\d+$/.test(raw))) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : null;
}

/** 3 桁ごとに区切る（例: 1000 → "1,000"） */
export function formatCoinAmount(amount: number): string {
  return String(amount).replace(/\B(?=(\d{3})+$)/g, ",");
}

/** 残高の表示。null は読み込めなかったとき */
export function formatCoinBalance(balance: number | null): string {
  return balance === null ? "コインの残高を読み込めませんでした。" : `コイン: ${formatCoinAmount(balance)} 枚`;
}

/** 完了の直後の表示。null は、その記録にコインが付いていないとき（1 日 1 回分の上限など）。photoBonus は撮影ボーナスの分（なければ null。Issue #284） */
export function formatEarnedCoins(amount: number | null, photoBonus: number | null = null): string {
  if (amount === null) return "この記録にはコインが付いていません（入浴のコインは 1 日 1 回分までです）。";
  return photoBonus === null
    ? `${formatCoinAmount(amount)} コインもらいました。`
    : `${formatCoinAmount(amount + photoBonus)} コインもらいました（うち撮影ボーナス ${formatCoinAmount(photoBonus)}）。`;
}
