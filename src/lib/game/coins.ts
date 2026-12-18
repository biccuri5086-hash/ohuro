// コインの設定値（Issue #162。画面・環境に依存しない）。数値はすべて【仮】で、確定扱いしない（GAME_DESIGN.md 2 章、OPEN-1・OPEN-3）

/**
 * 入浴の完了の自己申告 1 回あたりのコイン【仮】（GAME_DESIGN.md 2 章の仮値 10 枚）。
 * 一定の値にする: 遅延時間・開始の遅さで増減させない（先延ばしで得をする仕組みを作らない。GAME_DESIGN.md 1 章）。
 * 1 日の上限は未確定なので持たない。写真チェックの結果は見ない（写真失敗時の報酬は OPEN-1 が未確定）
 */
export const COIN_REWARD_BATH_FINISH = 10;

/** 台帳の理由の種類（DB の check は形だけ検査する）。ここにあるものだけをサーバーが使う */
export const COIN_REASON_BATH_FINISH = "bath_finish";

/** 入浴の記録に由来する付与の冪等キー。同じ記録からは同じキーになる */
export function bathFinishIdempotencyKey(bathRecordId: number | string | bigint): string {
  return `bath_record:${String(bathRecordId)}`;
}
