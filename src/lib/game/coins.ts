// コインの設定値（Issue #162・#271。画面・環境に依存しない）。数値はすべて【仮】で、確定扱いしない（GAME_DESIGN.md 2 章、OPEN-3）

/**
 * 入浴の完了の自己申告 1 回あたりのコイン【仮】（GAME_DESIGN.md 2 章。D-213-2）。
 * アプリの流れで付く量は、DB の関数 public.bath_finish_coin_reward が決める（record_bath_finish の中で付与する）。
 * この値はそれと同じにする（tests/db/bath-finish-coins.test.ts で一致を確かめている）。
 * 一定の値にする: 遅延時間・開始の遅さで増減させない（先延ばしで得をする仕組みを作らない。GAME_DESIGN.md 1 章）。
 * 写真チェックの結果は見ない（通らなくても入浴のコインは残る。D-231-1）
 */
export const COIN_REWARD_BATH_FINISH = 1000;

/** 台帳の理由の種類（DB の check は形だけ検査する）。ここにあるものだけをサーバーが使う */
export const COIN_REASON_BATH_FINISH = "bath_finish";

/** 撮影ボーナスのコイン【仮】（1,250 − 1,000。D-213-1・D-213-2）。量は DB の public.bath_photo_bonus_coin_reward が決め、この値はそれと同じにする（Issue #284） */
export const COIN_REWARD_PHOTO_BONUS = 250;
export const COIN_REASON_PHOTO_BONUS = "photo_bonus";

/** 入浴の記録に由来する付与の冪等キー。同じ記録からは同じキーになる（DB の record_bath_finish も同じ形のキーを使う） */
export function bathFinishIdempotencyKey(bathRecordId: number | string | bigint): string {
  return `bath_record:${String(bathRecordId)}`;
}
