// コインの設定値（Issue #162・#271。画面・環境に依存しない）。数値はすべて【仮】で、確定扱いしない（GAME_DESIGN.md 2 章、OPEN-3）

/**
 * 入浴の完了の自己申告 1 回あたりのコイン【仮】（GAME_DESIGN.md 2 章の仮値 1,000 枚。D-213-2）。
 * 実際に付く量は DB の関数 public.bath_finish_coin_amount が決める。ここは同じ値の写しで、一致は tests/db/bath-finish-coins.test.ts で確かめる。
 * 一定の値にする: 遅延時間・開始の遅さで増減させない（先延ばしで得をする仕組みを作らない。GAME_DESIGN.md 1 章）。
 * 1 日（日本時間の朝 4 時区切り【仮】）に付くのは 1 回分まで
 */
export const COIN_REWARD_BATH_FINISH = 1000;

/** 台帳の理由の種類（DB の check は形だけ検査する）。入浴の完了の付与に、DB の関数 public.award_bath_finish_coins が使う値 */
export const COIN_REASON_BATH_FINISH = "bath_finish";
