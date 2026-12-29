// アプリのプレイヤーレベルのごほうびの表示（Issue #318）。画面に依存しない処理だけを置く。
//  - 量は DB の台帳（player_level_rewards）から読んだ値だけを使う。ここに量を書かない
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
