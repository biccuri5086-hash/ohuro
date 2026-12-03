// 「50% スクロール」の判定（副作用なし。EXPERIMENT_PLAN.md 4.1）。
// 定義: 現在のスクロール位置 ÷（ページ全体の高さ − 画面の高さ）が 50% 以上。
// ページが画面に収まる（スクロールできない）場合は対象外（false）。

export function hasReachedHalf(scrollY: number, scrollHeight: number, viewportHeight: number): boolean {
  if (![scrollY, scrollHeight, viewportHeight].every((v) => Number.isFinite(v))) return false;
  const scrollable = scrollHeight - viewportHeight;
  if (scrollable <= 0) return false;
  return scrollY / scrollable >= 0.5;
}
