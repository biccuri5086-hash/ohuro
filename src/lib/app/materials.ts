// アプリの素材の売り場の表示と、買う操作の流れ（Issue #309）。画面に依存しない処理だけを置く。
//  - 値段・個数・1 日の上限・曜日・必要なレベル・今日あと何回かを決めるのは DB（public.my_material_shop と public.purchase_material）。
//    ここは DB から読んだ値を文にするだけで、設定の写し（../game/materials）の数は出さず、値段も送らない
//  - 冪等キーは家具の購入と同じで、「確認して買う」操作 1 回に 1 つ
//  - 素材はレベルのごほうびでも増え、節目で減るので、持っている数では買えたかを判断しない。購入の履歴を冪等キーで引いて確かめる
//  - 急がせる言い方（残り時間・今だけ など）をしない
import { formatCoins, parseCoinValue } from "./coins";
import { newPurchaseKey } from "./furniture";
import type { PlayerLevel } from "./level";

export type MaterialShopItem = {
  id: string;
  name: string;
  /** 1 回に買える個数と、その値段 */
  quantity: number;
  price: number;
  dailyLimit: number;
  /** 売る曜日（1 = 月 … 7 = 日） */
  weekdays: number[];
  requiredPlayerLevel: number;
  onSaleToday: boolean;
  /** 今日あと何回買えるか */
  remainingToday: number;
  owned: number;
};

/** balance と player は、読めなかったときだけ null */
export type MaterialShopState = { items: MaterialShopItem[]; balance: number | null; player: PlayerLevel | null };

/** 買う操作 1 回分。やり直しでもキーを変えない */
export type MaterialAttempt = {
  key: string;
  materialId: string;
  name: string;
  quantity: number;
  price: number;
  /** 一度送ったことがあるか（前の送信が、DB では済んでいるかもしれない） */
  sent: boolean;
};

type CallResult = { data?: unknown; error: { message?: string } | null };

const WEEKDAY_NAMES = ["月", "火", "水", "木", "金", "土", "日"];

/** public.my_material_shop の行から、売り場の品を作る。読めない値が 1 つでもあれば null（でたらめな数を出さない） */
export function materialShopItems(rows: unknown): MaterialShopItem[] | null {
  if (!Array.isArray(rows)) return null;
  const items: MaterialShopItem[] = [];
  for (const row of rows as Record<string, unknown>[]) {
    const quantity = parseCoinValue(row.quantity);
    const price = parseCoinValue(row.price);
    const dailyLimit = parseCoinValue(row.daily_limit);
    const requiredPlayerLevel = parseCoinValue(row.required_player_level);
    const remainingToday = parseCoinValue(row.remaining_today);
    const owned = parseCoinValue(row.owned);
    const weekdays = Array.isArray(row.weekdays) ? row.weekdays.map(Number) : [];
    if (
      quantity === null ||
      price === null ||
      dailyLimit === null ||
      requiredPlayerLevel === null ||
      remainingToday === null ||
      owned === null ||
      weekdays.length === 0 ||
      weekdays.some((day) => !WEEKDAY_NAMES[day - 1]) ||
      typeof row.on_sale_today !== "boolean"
    ) {
      return null;
    }
    items.push({
      id: String(row.material_id),
      name: String(row.name),
      quantity,
      price,
      dailyLimit,
      weekdays,
      requiredPlayerLevel,
      onSaleToday: row.on_sale_today,
      remainingToday,
      owned,
    });
  }
  return items;
}

export function weekdaysText(weekdays: readonly number[]): string {
  if (weekdays.length === WEEKDAY_NAMES.length) return "毎日";
  return [...weekdays]
    .sort((a, b) => a - b)
    .map((day) => `${WEEKDAY_NAMES[day - 1]}曜`)
    .join("・");
}

/** 今日あと何個買えるか。レベルが足りるかは含めない */
export function remainingText(item: MaterialShopItem): string {
  if (!item.onSaleToday) return "今日は売っていません。";
  if (item.remainingToday === 0) return "今日あと買える数: 0 個";
  return `今日あと買える数: ${formatCoins(item.remainingToday * item.quantity)} 個（${item.remainingToday} 回分）`;
}

/** 「買う」を押せるか。押せないときは理由（null なら押せる） */
export function cannotBuyMaterialReason(item: MaterialShopItem, balance: number | null, level: number | null): string | null {
  if (item.requiredPlayerLevel > 1) {
    if (level === null) return "プレイヤーレベルを読み込めていないので、いまは買えません。";
    if (level < item.requiredPlayerLevel) return `プレイヤーレベル ${item.requiredPlayerLevel} から買えます。いまは ${level} です。`;
  }
  if (!item.onSaleToday) return `今日は売る日ではありません。売る日は${weekdaysText(item.weekdays)}です。`;
  if (item.remainingToday === 0) return "今日の分は、もう買いました。";
  if (balance === null) return "持っているコインを読み込めていないので、いまは買えません。";
  if (balance < item.price) return `コインが ${formatCoins(item.price - balance)} 足りないので、いまは買えません。`;
  return null;
}

/** 確認の表示を開くたびに 1 つ作る */
export function newMaterialAttempt(item: MaterialShopItem): MaterialAttempt {
  return { key: newPurchaseKey(), materialId: item.id, name: item.name, quantity: item.quantity, price: item.price, sent: false };
}

/** 確認の表示の文。使うコインと、買った後の残り */
export function materialConfirmText(attempt: MaterialAttempt, balance: number): string {
  return `${attempt.name} ${formatCoins(attempt.quantity)} 個で ${formatCoins(attempt.price)} コインを使います。持っているコインは ${formatCoins(balance)} で、買うと残りは ${formatCoins(balance - attempt.price)} です。`;
}

const NOT_CHARGED = "コインは減っていません。";

/** DB の関数が拒否したときの文言（purchase_material と purchase_material_at の raise exception）。それ以外（通信エラーなど）は null */
export function materialErrorMessage(message: string | undefined): string | null {
  switch (message) {
    case "insufficient coins":
      return `コインが足りないため、買えませんでした。${NOT_CHARGED}`;
    case "daily limit reached":
      return `今日買える分は、もう買っています。${NOT_CHARGED}`;
    case "material is not on sale today":
      return `今日は売る日ではないため、買えませんでした。${NOT_CHARGED}`;
    case "player level too low":
      return `プレイヤーレベルが足りないため、買えませんでした。${NOT_CHARGED}`;
    case "material not found":
      return `この素材が見つかりませんでした。${NOT_CHARGED}`;
    case "idempotency key already used for another item":
    case "invalid idempotency key":
      return `購入を受け付けられませんでした。${NOT_CHARGED}お手数ですが、もう一度「買う」からやり直してください。`;
    case "not authenticated":
      return "ログインの期限が切れているようです。ログインし直してください。";
    default:
      return null;
  }
}

const STALE = "いまの状態を読み込めませんでした。「再読み込み」を押して確かめてください。";
const SAFE_RESEND = "「同じ購入をもう一度送る」を押すと、まだ買えていなければ買い、買えていれば何も減りません。";

/** 結果が分からない購入の案内 */
export function unresolvedMaterialText(attempt: MaterialAttempt): string {
  return `「${attempt.name} ${formatCoins(attempt.quantity)} 個」を買えたかどうか、まだ分かっていません。${SAFE_RESEND}`;
}

/**
 * 素材を 1 回分買う。成功でも失敗でも売り場を読み直し、分かったことだけを文にする。
 * find は、このキーの購入の履歴があるかを引く（読めなければ false）。settled が false のときは結果が分からないので、
 * 呼び出す側は attempt を捨てず、やり直しに同じものを使う
 */
export async function buyMaterial(
  attempt: MaterialAttempt,
  call: () => PromiseLike<CallResult>,
  reload: () => Promise<MaterialShopState | null>,
  find: () => Promise<boolean>,
): Promise<{ settled: boolean; message: string }> {
  let result: CallResult;
  try {
    result = await call();
  } catch {
    result = { error: {} };
  }
  const known = result.error ? materialErrorMessage(result.error.message) : null;
  // ログインの確認は再送の確認より先に行われるので、前に送った分が済んでいるかはこの拒否では分からない
  const rejected = known !== null && !(attempt.sent && result.error?.message === "not authenticated");
  const found = result.error !== null && !rejected && (await find().catch(() => false));
  const state = await reload();

  if (result.error && !found) {
    if (rejected) return { settled: true, message: state ? known : `${known}${STALE}` };
    return { settled: false, message: `${known ?? ""}${unresolvedMaterialText(attempt)}${state ? "" : STALE}` };
  }
  const name = `「${attempt.name} ${formatCoins(attempt.quantity)} 個」`;
  const done = found ? `応答は届きませんでしたが、${name}は買えていました。` : `${name}を買いました。`;
  if (!state) return { settled: true, message: `${done}ただし、${STALE}` };
  const owned = state.items.find((i) => i.id === attempt.materialId)?.owned;
  const now = [
    owned === undefined ? null : `持っている数は ${formatCoins(owned)} 個`,
    state.balance === null ? null : `残りのコインは ${formatCoins(state.balance)} `,
  ].filter((part) => part !== null);
  return { settled: true, message: now.length > 0 ? `${done}${now.join("、")}です。` : done };
}
