// アプリのお湯わらしの好感度（なかよし度）の表示と、なでる・選ぶ操作の後の読み直しの流れ（Issue #334。D-329-1）。画面に依存しない処理だけを置く。
//  - 好感度を付けて確定するのは DB の関数（touch_pet・record_bath_finish）。ここは DB が返した段階を文にするだけ
//  - 画面には段階だけを出し、好感度の数値（累計の値）は出さない（相談役の回答 2026-12-29「段階だけ」）
//  - なでるの上限に届いても責めない。「下がる」「減る」とは言わない（好感度は下がらない）
//  - バトルとは結びつけない（凍結。D-323-2）。段階ごとの効果（ボイス・エモートなど）の中身はまだ無いので、効果を約束しない
//  - なでるのコイン（Issue #347・D-337-3。好感度が最大の子でも付く: D-347-1）: 付けるのは DB の touch_pet。ここは DB が返した「付いたコイン」と「今日あと何回」を文にするだけ。
//    もらい終わっても責めない・焦らせない（「今のうち」「急いで」と言わない）
//  - 段階ごとに開いたもの（称号・名前のセリフ・ボイスとエモートの「開いた／まだ」・レベル上限）は DB の my_pet_affection_rewards が決める（Issue #346・D-339-1）
//  - 呼び名（お湯わらしが呼んでくれる、利用者の名前）は任意。DB の set_call_name だけで書き、外部のサービスへは送らない
//  - なでたときのハート（Issue #353。表示だけ）: 好感度が実際に上がったとき（DB が accepted を返したとき）だけ出す。
//    最大の子（max_reached。コインだけ）・その子の 1 日の上限・持っていない子・通信エラーでは出さない。好感度の量・回数は変えない
import {
  AFFECTION_EMOTE_STAGES,
  AFFECTION_LEVEL_CAPS,
  AFFECTION_MAX_STAGE,
  AFFECTION_VOICE_STAGES,
  CALL_NAME_MAX_LENGTH,
  TOUCH_COIN_REWARD,
  type AffectionTitleId,
} from "../game/affection";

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

/** なでたときに出るハートの、出ている長さ（ミリ秒）【仮】。この間に上へふわっと動いて消える（動きを減らす設定では動かさずに出して消す） */
export const TOUCH_HEART_DURATION_MS = 1000;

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
 * 通信エラーのときは、届いたか分からないので「増えた」とも「増えなかった」とも言わない。
 * onHeart は、好感度が実際に上がったとき（accepted が真）だけ呼ぶ（画面がハートを出す。Issue #353）
 */
export async function touchPet(
  name: string,
  before: number | undefined,
  call: () => PromiseLike<{ data?: unknown; error: CallResult["error"] }>,
  reload: () => Promise<AffectionState | null>,
  onHeart?: () => void,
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
        : `${name}をなでました。なかよし度が少し上がりました。`;
    // コインは、受け付けられたときと、好感度が最大の子をなでたとき（D-347-1）だけ付く。その子の上限（daily_limit）では出さない
    const coinable = result.accepted || result.reason === "max_reached";
    const withCoins = coinable ? `${message}${touchCoinText(result.coins, result.coin_touches_left)}` : message;
    // ハートは好感度が上がったときだけ（max_reached はコインだけなので出さない）
    if (result.accepted === true) onHeart?.();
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

// ── 段階ごとに開いたもの（Issue #346。D-339-1。数値・文言はすべて【仮】） ──

/** レベル上限に届いたときの案内（入浴を責めない。D-339-1 の 2） */
export const LEVEL_CAP_TEXT = "なかよしになると、もっと育てられるよ";

/** お湯わらし 1 体の、段階から開いたもの（public.my_pet_affection_rewards の行） */
export type AffectionReward = {
  stage: number;
  levelCap: number;
  atLevelCap: boolean;
  title: AffectionTitleId | null;
  callNameLine: boolean;
  voices: number;
  emotes: number;
};

/** 称号の表示の文言 */
const TITLE_TEXT: Record<AffectionTitleId, string> = {
  nakayoshi: "なかよし",
  ichiban_nakayoshi: "いちばんのなかよし",
};

/** 0 以上 max 以下の整数か */
const isCountUpTo = (value: unknown, max: number) => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= max;

/** my_pet_affection_rewards の結果から、お湯わらしごとの開いたものを作る。読めない値があれば null */
export function parseAffectionRewards(rows: unknown): Record<string, AffectionReward> | null {
  if (!Array.isArray(rows)) return null;
  const result: Record<string, AffectionReward> = {};
  for (const row of rows as Record<string, unknown>[]) {
    const stage = parseStage(row?.stage);
    if (typeof row?.item_id !== "string" || stage === null) return null;
    if (!(AFFECTION_LEVEL_CAPS as readonly unknown[]).includes(row.level_cap)) return null;
    if (typeof row.at_level_cap !== "boolean" || typeof row.call_name_line !== "boolean") return null;
    if (row.title !== null && !(typeof row.title === "string" && row.title in TITLE_TEXT)) return null;
    if (!isCountUpTo(row.voices, AFFECTION_VOICE_STAGES.length) || !isCountUpTo(row.emotes, AFFECTION_EMOTE_STAGES.length)) return null;
    result[row.item_id] = {
      stage,
      levelCap: row.level_cap as number,
      atLevelCap: row.at_level_cap,
      title: (row.title as AffectionTitleId | null) ?? null,
      callNameLine: row.call_name_line,
      voices: row.voices as number,
      emotes: row.emotes as number,
    };
  }
  return result;
}

/** 称号の文言（まだ無ければ null） */
export function titleText(title: AffectionTitleId | null): string | null {
  return title ? `称号「${TITLE_TEXT[title]}」` : null;
}

/** レベル上限の案内。上限に届いていれば、責めない言い方で、なかよしになると先へ進めることを知らせる */
export function levelCapText(reward: AffectionReward): string {
  return reward.atLevelCap ? `いまは Lv${reward.levelCap} まで育てられます。${LEVEL_CAP_TEXT}。` : `いまは Lv${reward.levelCap} まで育てられます。`;
}

/** ボイス・専用エモートの「開いた／まだ」（中身は後で用意する。音声・絵はまだ無い） */
export function unlocksText(reward: AffectionReward): string[] {
  const line = (label: string, total: number, opened: number) =>
    Array.from({ length: total }, (_, i) => `${label} ${i + 1}: ${i < opened ? "開いた" : "まだ"}`).join("・");
  return [line("ボイス", AFFECTION_VOICE_STAGES.length, reward.voices), line("専用エモート", AFFECTION_EMOTE_STAGES.length, reward.emotes)];
}

/** ボイスと専用エモートの中身がまだ無いことの案内（開いても、いまは聞けない・見られない） */
export const UNLOCKS_NOTE_TEXT = "ボイスと専用エモートは、開いたかどうかだけを出しています。声と動きは、これから用意します。";

/**
 * 名前で呼んでくれるセリフ（文字）【仮。セリフの中身は未定（D-339-1 の保留）】。
 * まだ開いていなければ null。呼び名を入れていなければ、呼び名なしのセリフにする
 */
export function callNameLineText(reward: AffectionReward, callName: string | null): string | null {
  if (!reward.callNameLine) return null;
  return callName ? `「${callName}、いっしょにいてくれて、うれしいな」` : "「いっしょにいてくれて、うれしいな」";
}

/** 呼び名の前後の空白（全角も）を除く。DB の set_call_name と同じ */
export function normalizeCallName(input: string): string {
  return input.replace(/^[ \u3000]+|[ \u3000]+$/g, "");
}

/** 呼び名の文字数（DB の char_length と同じく、コードポイントで数える） */
export function callNameLength(input: string): number {
  return [...normalizeCallName(input)].length;
}

/** 呼び名を送る前の確かめ。送れないときは理由を返す（空は「呼び名なしに戻す」として送れる） */
export function callNameProblem(input: string): string | null {
  const name = normalizeCallName(input);
  if (callNameLength(name) > CALL_NAME_MAX_LENGTH) return `呼び名は ${CALL_NAME_MAX_LENGTH} 文字までです。`;
  // 改行などの制御文字は入れない（DB でも拒否する）
  if (/[\u0000-\u001f\u007f-\u009f]/.test(name)) return "呼び名に使えない文字が入っています。";
  return null;
}

/** DB の set_call_name が拒否したときの文言。入れた値は文に入れない */
export function callNameErrorMessage(message: string | undefined): string | null {
  switch (message) {
    case "call name too long":
      return `呼び名は ${CALL_NAME_MAX_LENGTH} 文字までです。`;
    case "call name invalid":
      return "呼び名に使えない文字が入っています。";
    case "not authenticated":
      return "ログインの期限が切れているようです。ログインし直してください。";
    default:
      return null;
  }
}

/** my_call_name の結果から呼び名を読む（入れていなければ null）。読めなければ undefined */
export function parseCallName(data: unknown): string | null | undefined {
  if (data === null) return null;
  if (typeof data !== "string") return undefined;
  return callNameLength(data) >= 1 && callNameLength(data) <= CALL_NAME_MAX_LENGTH ? data : undefined;
}

/**
 * 呼び名を決める操作。送る前に確かめ、送った後は読み直した実際の呼び名で結果を決める。
 * reload は読み直した呼び名（入れていなければ null、読めなければ undefined）を返す
 */
export async function saveCallName(
  input: string,
  call: (name: string) => PromiseLike<CallResult>,
  reload: () => Promise<string | null | undefined>,
): Promise<string> {
  const problem = callNameProblem(input);
  if (problem) return problem;
  const name = normalizeCallName(input);
  const { error } = await settle(() => call(name));
  const current = await reload();
  if (current !== undefined && (current ?? "") === name) {
    return name ? `呼び名を「${name}」にしました。` : "呼び名を消しました。呼び名なしのセリフになります。";
  }
  const known = error && callNameErrorMessage(error.message);
  if (known) return current === undefined ? `${known}${STALE}` : known;
  return current === undefined ? `保存できたか分かりませんでした。${STALE}` : "保存できたか分かりませんでした。いまの呼び名を読み直しました。";
}
