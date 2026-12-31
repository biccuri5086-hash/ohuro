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

/** 撮影ボーナス【仮】（Issue #284。入浴のコインと合わせて 1.25 倍。D-213-1）。実際の量は DB の関数 public.bath_photo_bonus_coin_reward が決める。一致は tests/db/photo-bonus-coins.test.ts で確かめる */
export const COIN_REWARD_PHOTO_BONUS = 250;
export const COIN_REASON_PHOTO_BONUS = "photo_bonus";

/**
 * 台帳の理由「時間通りボーナス」（Issue #341・D-337-1）。量（200【仮】）・幅（予定の 30 分後【仮】まで）・予定の変更から開始までの時間（3 時間【仮】）は
 * DB の関数 public.bath_on_time_bonus_settings の 1 か所だけで決め、ここには写さない。判定と付与は public.record_bath_finish の中で DB が行う
 */
export const COIN_REASON_ON_TIME_BONUS = "on_time_bonus";

/**
 * 台帳の理由「月のスタンプ」（Issue #342・D-337-2）。節目（3・5・7・10 回【仮】）と量（500・1,000・1,000・2,000【仮】）は
 * DB の関数 public.monthly_stamp_settings の 1 か所だけで決め、ここには写さない。数え方と付与は public.record_bath_finish の中で DB が行う
 */
export const COIN_REASON_MONTHLY_STAMP = "monthly_stamp";
