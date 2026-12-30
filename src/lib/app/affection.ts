// アプリのお湯わらしの好感度（なかよし度）の表示と、なでる・選ぶ操作の後の読み直しの流れ（Issue #334。D-329-1）。画面に依存しない処理だけを置く。
//  - 好感度を付けて確定するのは DB の関数（touch_pet・record_bath_finish）。ここは DB が返した段階を文にするだけ
//  - 画面には段階だけを出し、好感度の数値（累計の値）は出さない（相談役の回答 2026-12-29「段階だけ」）
//  - なでるの上限に届いても責めない。「下がる」「減る」とは言わない（好感度は下がらない）
//  - バトルとは結びつけない（凍結。D-323-2）。段階ごとの効果（ボイス・エモートなど）の中身はまだ無いので、効果を約束しない
//  - なでるのコイン（Issue #347・D-337-3。好感度が最大の子でも付く: D-347-1【提案】）: 付けるのは DB の touch_pet。ここは DB が返した「付いたコイン」と「今日あと何回」を文にするだけ。
//    もらい終わっても責めない・焦らせない（「今のうち」「急いで」と言わない）
import { AFFECTION_MAX_STAGE, TOUCH_COIN_REWARD } from "../game/affection";

/** 画面が DB から読んだ好感度の状態 */
export type AffectionState = {
  /** お湯わらしごとの段階（1〜最大）。public.my_pet_affection の行 */
  stages: Record<string, number>;
  /** いまの「いっしょにお風呂に入る子」（選んでいなければ、最初に受け取った子）。いなければ null */
  buddy: string | null;
  /** 自分で選んだか。選んでいなければ自動 */
  buddyChosen: boolean;
  /** お湯わらしごとの、今日あと何回なでて好感度が上がるか（上限は 1 体ごと）。public.my_pet_affection の行 */
  touchesLeft: Record<string, number>;
  /** 今日あと何回なでるとコインが付くか（全部のお湯わらしの合計）。public.my_touch_coins_left。読まなかったときは無い */
  touchCoinsLeft?: number;
};

type CallResult = { error: { message?: string } | null };
type TouchResult = {
  accepted: boolean;
  reason: string | null;
  stage: number;
  touches_left: number;
  /** 今回付いたコイン（付かなければ 0） */
  coins?: number;
  /** 今日あと何回なでるとコインが付くか */
  coin_touches_left?: number;
};

/** 0 以上の整数か */
function isCount(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0;
}

/** 段階として読める値か（1〜最大の整数） */
function parseStage(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isInteger(n) && n >= 1 && n <= AFFECTION_MAX_STAGE ? n : null;
}

/**
 * my_pet_affection と my_affection_status の結果から状態を作る。読めない値があれば null。
 * coinsLeft（my_touch_coins_left の結果）を渡したときは、今日あと何回なでるとコインが付くかも入れる
 */
export function parseAffectionState(rows: unknown, status: unknown, coinsLeft?: unknown): AffectionState | null {
  if (!Array.isArray(rows)) return null;
  const stages: Record<string, number> = {};
  const touchesLeft: Record<string, number> = {};
  for (const row of rows as { item_id?: unknown; stage?: unknown; touches_left?: unknown }[]) {
    const stage = parseStage(row?.stage);
    if (typeof row?.item_id !== "string" || stage === null) return null;
    if (!Number.isInteger(row.touches_left) || (row.touches_left as number) < 0) return null;
    stages[row.item_id] = stage;
    touchesLeft[row.item_id] = row.touches_left as number;
  }
  const s = (Array.isArray(status) ? status[0] : status) as { bath_buddy?: unknown; buddy_chosen?: unknown } | null | undefined;
  if (!s || typeof s.buddy_chosen !== "boolean") return null;
  if (s.bath_buddy !== null && typeof s.bath_buddy !== "string") return null;
  const state: AffectionState = { stages, buddy: s.bath_buddy ?? null, buddyChosen: s.buddy_chosen, touchesLeft };
  if (coinsLeft !== undefined) {
    if (!isCount(coinsLeft)) return null;
    state.touchCoinsLeft = coinsLeft;
  }
  return state;
}

/** 段階をハートで出す（数値は出さない）。読み上げ用の文も返す */
export function affectionStageView(stage: number | undefined): { hearts: string; spoken: string; isMax: boolean } {
  const value = parseStage(stage) ?? 1;
  return {
    hearts: "♥".repeat(value) + "♡".repeat(AFFECTION_MAX_STAGE - value),
    spoken: `なかよし度、ハート ${AFFECTION_MAX_STAGE} つのうち ${value} つ`,
    isMax: value === AFFECTION_MAX_STAGE,
  };
}

/** なでるの案内（画面の上に 1 つ）。回数の上限は 1 体ごとに数える。好感度の量は出さない */
export const TOUCH_GUIDE_TEXT = "絵をタップすると、なでてあげられます。なでる回数は、1 体ずつ数えます。";

/** その子の今日のなでるの案内（お湯わらしごと）。上限に届いても責めない。好感度の量は出さない */
export function touchGuideText(touchesLeft: number | undefined): string {
  return touchesLeft === undefined || touchesLeft > 0
    ? "今日は、まだなでてあげられます。"
    : "今日は、たくさんなでてもらいました。また明日も、なでてあげてください。";
}

/**
 * 今日のなでるのコインの案内（画面の上に 1 つ。全部のお湯わらしの合計で数える）。読めていなければ null。
 * もらい終わっても責めない・焦らせない。なでる・なかよし度はコインと関係なく続けられる
 */
export function touchCoinGuideText(coinsLeft: number | undefined): string | null {
  if (coinsLeft === undefined) return null;
  return coinsLeft > 0
    ? `なでると、コインも少しもらえます（1 回 ${TOUCH_COIN_REWARD}。今日はあと ${coinsLeft} 回。全部の子を合わせて数えます）。`
    : "今日のなでるのコインは、もうもらいました。また明日もらえます。";
}

/** なでた後の、コインの反応（付いたときだけ）。付かなかったときは空の文字列 */
export function touchCoinText(coins: number | undefined, coinsLeft: number | undefined): string {
  if (!isCount(coins) || coins <= 0) return "";
  if (!isCount(coinsLeft)) return `コイン +${coins}。`;
  return coinsLeft > 0 ? `コイン +${coins}（今日はあと ${coinsLeft} 回もらえます）。` : `コイン +${coins}（今日のなでるのコインは、これでおしまいです）。`;
}

/** いっしょにお風呂に入る子の案内 */
export function buddyText(state: AffectionState, name: string | null): string {
  if (!state.buddy || !name) return "いっしょにお風呂に入る子は、まだいません。";
  return state.buddyChosen
    ? `いっしょにお風呂に入る子: ${name}。入浴を終えると、この子と少しなかよくなれます（1 日 1 回）。`
    : `いっしょにお風呂に入る子: ${name}（まだ選んでいないので、最初に来た子です）。入浴を終えると、この子と少しなかよくなれます（1 日 1 回）。`;
}

/** DB の関数が拒否したときの文言（touch_pet・set_bath_buddy の raise exception）。それ以外（通信エラーなど）は null */
export function affectionErrorMessage(message: string | undefined): string | null {
  switch (message) {
    case "pet not owned":
      return "このお湯わらしは見つかりませんでした。";
    case "not authenticated":
      return "ログインの期限が切れているようです。ログインし直してください。";
    default:
      return null;
  }
}

async function settle<T>(call: () => PromiseLike<{ data?: T; error: CallResult["error"] }>): Promise<{ data?: T; error: CallResult["error"] }> {
  try {
    return await call();
  } catch {
    return { error: {} };
  }
}

const STALE = "いまの状態を読み込めませんでした。「読み直す」を押して確かめてください。";

/**
 * なでる操作。DB の返した結果（増えたか・上限か・段階）で文を決め、その後に状態を読み直す。
 * 通信エラーのときは、届いたか分からないので「増えた」とも「増えなかった」とも言わない
 */
export async function touchPet(
  name: string,
  before: number | undefined,
  call: () => PromiseLike<{ data?: unknown; error: CallResult["error"] }>,
  reload: () => Promise<AffectionState | null>,
): Promise<string> {
  const { data, error } = await settle(call);
  const state = await reload();
  const result = (Array.isArray(data) ? data[0] : data) as TouchResult | null | undefined;
  if (!error && result && typeof result.accepted === "boolean") {
    const message = !result.accepted
      ? result.reason === "max_reached"
        ? `${name}とは、もういちばんのなかよしです。`
        : `${name}は、今日はもう満足そうです。また明日も、なでてあげてください。`
      : before !== undefined && result.stage > before
        ? `${name}をなでました。なかよし度のハートが 1 つ増えました。`
        : `${name}をなでました。うれしそうです。`;
    // コインは、受け付けられたときと、好感度が最大の子をなでたとき（D-347-1【提案】）だけ付く。その子の上限（daily_limit）では出さない
    const coinable = result.accepted || result.reason === "max_reached";
    const withCoins = coinable ? `${message}${touchCoinText(result.coins, result.coin_touches_left)}` : message;
    return state ? withCoins : `${withCoins}${STALE}`;
  }
  const known = error && affectionErrorMessage(error.message);
  if (known) return state ? known : `${known}${STALE}`;
  return state ? "うまく届いたか分かりませんでした。いまの状態を読み直しました。" : `うまく届いたか分かりませんでした。${STALE}`;
}

/** いっしょにお風呂に入る子を選ぶ操作。読み直した実際の状態で結果を決める */
export async function saveBuddy(
  itemId: string,
  name: string,
  call: () => PromiseLike<CallResult>,
  reload: () => Promise<AffectionState | null>,
): Promise<string> {
  const { error } = await settle(call);
  const state = await reload();
  if (state?.buddyChosen && state.buddy === itemId) return `${name}を、いっしょにお風呂に入る子にしました。`;
  const known = error && affectionErrorMessage(error.message);
  if (known) return state ? known : `${known}${STALE}`;
  if (!error) return state ? "選びましたが、その後に別の子に変わっています。いまの子を表示しています。" : `${name}を選びました。ただし、${STALE}`;
  return state ? "選べたか分かりませんでした。いまの状態を読み直しました。" : `選べたか分かりませんでした。${STALE}`;
}
