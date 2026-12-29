// アプリのプレイヤーレベルと、レベルが上がったときのごほうびの表示（Issue #309・#318）。画面に依存しない処理だけを置く。
//  - レベルと経験値は DB の my_player_level、ごほうびの量は DB の台帳（player_level_rewards）から読んだ値だけを使う。ここに量を書かない
//  - 次のレベルを急がせる言い方をしない
import { formatCoins, parseCoinValue } from "./coins";

/** 1 つの入浴の完了で渡った台帳の行から、完了の画面に出す文を作る。行が無いか、読めない値があれば null */
export function earnedLevelRewardMessage(rows: { level: unknown; coins: unknown; yunohana: unknown }[]): string | null {
  let level = 0;
  let coins = 0;
  let yunohana = 0;
  for (const row of rows) {
    const [l, c, y] = [parseCoinValue(row.level), parseCoinValue(row.coins), parseCoinValue(row.yunohana)];
    if (l === null || c === null || y === null) return null;
    level = Math.max(level, l);
    coins += c;
    yunohana += y;
  }
  if (rows.length === 0) return null;
  const items = [...(coins > 0 ? [`コイン ${formatCoins(coins)}`] : []), `湯の花 ${formatCoins(yunohana)} 個`];
  return `プレイヤーレベルが ${level} になりました。ごほうび: ${items.join("と")}。`;
}

export type PlayerLevel = { level: number; expToNext: number };

/** public.my_player_level の返り値（1 行）。読めなければ null（レベル 1 と取り違えない） */
export function parsePlayerLevel(data: unknown): PlayerLevel | null {
  const row = (Array.isArray(data) ? data[0] : data) as { level?: unknown; exp_to_next?: unknown } | null | undefined;
  const level = parseCoinValue(row?.level);
  const expToNext = parseCoinValue(row?.exp_to_next);
  return level === null || level < 1 || expToNext === null ? null : { level, expToNext };
}

export function playerLevelText(player: PlayerLevel | null): string {
  return player === null
    ? "プレイヤーレベル: 読み込めませんでした"
    : `プレイヤーレベル: ${player.level}（次のレベルまで経験値 ${formatCoins(player.expToNext)}）`;
}
