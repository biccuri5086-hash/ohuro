// プレイヤーレベルの設定値と計算（Issue #309。画面・環境に依存しない。Web とアプリで共有する）。
// 数値はすべて【仮】（Issue #308）。経験値とレベルを決めるのは DB（public.player_level_settings・player_level_state）で、
// ここは表示用の写し。一致は tests/db/player-level.test.ts で確かめる。レベルの上限は未決定なので持たない

/** 入浴の完了 1 回（1 日 1 回まで）で付く経験値【仮】。入浴の長さ・遅延時間・写真では変わらない */
export const PLAYER_BATH_EXP = 100;
/** 1 レベル上がるのに要る経験値【仮】 */
export const PLAYER_EXP_PER_LEVEL = 300;

/** 経験値の合計から決まるレベルと、次のレベルまでの経験値 */
export function playerLevelState(exp: number): { level: number; expToNext: number } {
  return { level: 1 + Math.floor(exp / PLAYER_EXP_PER_LEVEL), expToNext: PLAYER_EXP_PER_LEVEL - (exp % PLAYER_EXP_PER_LEVEL) };
}
