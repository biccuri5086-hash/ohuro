// 無料ガチャの設定値（Issue #164。画面・環境に依存しない）。数値はすべて【仮】で、確定扱いしない（GAME_DESIGN.md 2・6 章、OPEN-3・OPEN-4）

/**
 * ガチャ 1 回で消費するコイン【仮】（GAME_DESIGN.md 2 章の仮値 30 枚）。
 * 排出率は未設定（Gate 3 で設計）。DB の排出の表（public.gacha_pool）は空のままで、ここにも値を持たない。
 * 重複アイテムの扱い（OPEN-4）も未確定のため、決めない。
 */
export const GACHA_COST_COINS = 30;

/** 冪等キー（同じ操作の二重実行を防ぐ）。DB の check（1〜100 文字）と同じ。呼び出す側が決める */
export function isValidGachaIdempotencyKey(raw: unknown): raw is string {
  return typeof raw === "string" && raw.length >= 1 && raw.length <= 100;
}
