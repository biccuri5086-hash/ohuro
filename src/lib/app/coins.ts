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

/** 入浴の完了の後に出す文。amount は、その記録に付いた台帳の行の量（行が無ければ null） */
export function earnedCoinsMessage(amount: number | null): string {
  return amount !== null && amount > 0
    ? `この入浴で ${formatCoins(amount)} コインをもらいました。`
    : "この入浴に付いたコインはありません。入浴のコインは 1 日 1 回分までです。";
}
