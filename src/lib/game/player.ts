// プレイヤーレベルの設定値と計算（Issue #309・#318。画面・環境に依存しない。Web とアプリで共有する）。
// 数値はすべて【仮】（D-316-1）。経験値・レベル・ごほうびを決めるのは DB（public.player_level_settings・player_level_state・
// player_level_reward）で、ここは表示用の写し。一致は tests/db/player-level.test.ts で確かめる。レベルの上限は未決定なので持たない

/** 入浴の完了 1 回（1 日 1 回まで）で付く経験値【仮】。入浴の長さ・遅延時間・写真では変わらない */
export const PLAYER_BATH_EXP = 100;
/** レベル PLAYER_EARLY_MAX_LEVEL に届くまでの、1 レベル上がるのに要る経験値【仮】 */
export const PLAYER_EARLY_EXP_PER_LEVEL = 100;
/** 「はじめのうち」の終わりのレベル【仮】 */
export const PLAYER_EARLY_MAX_LEVEL = 5;
/** PLAYER_EARLY_MAX_LEVEL から先の、1 レベル上がるのに要る経験値【仮】 */
export const PLAYER_EXP_PER_LEVEL = 300;

/** 経験値の合計から決まるレベルと、次のレベルまでの経験値 */
export function playerLevelState(exp: number): { level: number; expToNext: number } {
  const earlyTotal = (PLAYER_EARLY_MAX_LEVEL - 1) * PLAYER_EARLY_EXP_PER_LEVEL;
  const [base, rest, per] =
    exp < earlyTotal ? [1, exp, PLAYER_EARLY_EXP_PER_LEVEL] : [PLAYER_EARLY_MAX_LEVEL, exp - earlyTotal, PLAYER_EXP_PER_LEVEL];
  return { level: base + Math.floor(rest / per), expToNext: per - (rest % per) };
}

/** そのレベルに上がったときのごほうび【仮】。5 の倍数は、コインと多めの湯の花 */
export function playerLevelReward(level: number): { coins: number; yunohana: number } {
  return level % 5 === 0 ? { coins: 1000, yunohana: 10 } : { coins: 0, yunohana: 3 };
}
