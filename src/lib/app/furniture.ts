// アプリの家具のお店の表示と、買う操作の流れ（Issue #300）。画面に依存しない処理だけを置く。
//  - 値段・買える数・残高・買えたかを決めるのは DB（public.furniture_catalog と public.purchase_furniture）。ここは DB から読んだ値を文にするだけで、値段は送らない
//  - 冪等キーは「確認して買う」操作 1 回に 1 つ。結果が分からないときは同じキーのまま残し、もう一度送っても二重に買わないようにする
//  - 部屋に置く画面はまだ無い（Issue #184）ので、いま置けるとは言わない
import { FURNITURE_GRADES } from "../game/furniture";
import { formatCoins, parseCoinValue } from "./coins";

/** 売っている家具 1 つと、本人が持っている数 */
export type ShopItem = {
  id: string;
  name: string;
  gradeLabel: string;
  price: number;
  limit: number;
  owned: number;
  /** 買うのに必要なプレイヤーレベル */
  requiredPlayerLevel: number;
};

/** 画面が DB から読んだ状態。balance は読めなかったときだけ null（0 と取り違えない） */
export type ShopState = { items: ShopItem[]; balance: number | null; playerLevel: number | null };

/** 買う操作 1 回分。やり直しでもキーと「送る前に持っていた数」を変えない */
export type PurchaseAttempt = {
  key: string;
  itemId: string;
  name: string;
  price: number;
  ownedBefore: number;
  /** 一度送ったことがあるか（前の送信が、DB では済んでいるかもしれない） */
  sent: boolean;
};

type CallResult = { data?: unknown; error: { message?: string } | null };

function gradeLabel(grade: unknown): string {
  return typeof grade === "string" && grade in FURNITURE_GRADES ? FURNITURE_GRADES[grade as keyof typeof FURNITURE_GRADES].label : "不明";
}

/** 一覧の行と所持品の行から、お店の品を作る。値段・買える数・必要なレベルが読めない行があれば null（でたらめな数を出さず、読み込みの失敗として扱う） */
export function shopItems(
  rows: readonly {
    item_id: unknown;
    name: unknown;
    grade: unknown;
    price: unknown;
    purchase_limit: unknown;
    required_player_level: unknown;
  }[],
  ownedRows: readonly { item_id: unknown }[],
): ShopItem[] | null {
  const owned = new Map<string, number>();
  for (const row of ownedRows) owned.set(String(row.item_id), (owned.get(String(row.item_id)) ?? 0) + 1);
  const items: ShopItem[] = [];
  for (const row of rows) {
    const price = parseCoinValue(row.price);
    const limit = parseCoinValue(row.purchase_limit);
    const requiredPlayerLevel = parseCoinValue(row.required_player_level);
    if (price === null || limit === null || requiredPlayerLevel === null) return null;
    const id = String(row.item_id);
    items.push({ id, name: String(row.name), gradeLabel: gradeLabel(row.grade), price, limit, owned: owned.get(id) ?? 0, requiredPlayerLevel });
  }
  return items;
}

/** 「買う」を押せるか。押せないときは理由（null なら押せる） */
export function cannotBuyReason(item: ShopItem, balance: number | null, playerLevel: number | null): string | null {
  if (item.owned >= item.limit) return `買えるのは ${item.limit} 個までです。もう ${item.owned} 個持っています。`;
  // レベル 1 で買える物は、レベルが読めなくても買える
  if (item.requiredPlayerLevel > 1) {
    if (playerLevel === null) return "プレイヤーレベルを読み込めていないので、いまは買えません。";
    if (playerLevel < item.requiredPlayerLevel) {
      return `プレイヤーレベル ${item.requiredPlayerLevel} から買えます。いまは ${playerLevel} です。`;
    }
  }
  if (balance === null) return "持っているコインを読み込めていないので、いまは買えません。";
  if (balance < item.price) return `コインが ${formatCoins(item.price - balance)} 足りないので、いまは買えません。`;
  return null;
}

/**
 * 冪等キー。DB の関数が受け取れる形（英数字と「-」）で、本人の中で重ならなければよい（秘密の値ではない）。
 * アプリの実行環境には crypto.randomUUID が無いことがあるので、時刻と乱数で作る
 */
export function newPurchaseKey(): string {
  const random = () => Math.random().toString(36).slice(2, 12);
  return `${Date.now().toString(36)}-${random()}-${random()}`;
}

/** 確認の表示を開くたびに 1 つ作る */
export function newPurchaseAttempt(item: ShopItem): PurchaseAttempt {
  return { key: newPurchaseKey(), itemId: item.id, name: item.name, price: item.price, ownedBefore: item.owned, sent: false };
}

/** 前に送った購入の結果が、まだ分からないままか。持っている数が増えていれば、買えていたとみなす */
export function isUnresolved(attempt: PurchaseAttempt, owned: number): boolean {
  return owned <= attempt.ownedBefore;
}

/** 確認の表示の文。使うコインと、買った後の残り */
export function purchaseConfirmText(attempt: PurchaseAttempt, balance: number): string {
  return `${formatCoins(attempt.price)} コインを使います。持っているコインは ${formatCoins(balance)} で、買うと残りは ${formatCoins(balance - attempt.price)} です。`;
}

const NOT_CHARGED = "コインは減っていません。";

/** DB の関数が拒否したときの文言（purchase_furniture の raise exception）。それ以外（通信エラーなど）は null */
export function furnitureErrorMessage(message: string | undefined): string | null {
  switch (message) {
    case "insufficient coins":
      return `コインが足りないため、買えませんでした。${NOT_CHARGED}`;
    case "purchase limit reached":
      return `買える数まで持っているため、買えませんでした。${NOT_CHARGED}`;
    case "player level too low":
      return `プレイヤーレベルが足りないため、買えませんでした。${NOT_CHARGED}`;
    case "furniture is not on sale":
      return `この家具は、いまは売っていません。${NOT_CHARGED}`;
    case "furniture not found":
      return `この家具が見つかりませんでした。${NOT_CHARGED}`;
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

/** 結果が分からない購入の案内。owned は読み直した数（読み直せなければ null、売り終わって一覧に無ければ undefined） */
export function unresolvedText(attempt: PurchaseAttempt, owned: number | null | undefined): string {
  const count = owned === null ? STALE : owned === undefined ? "この家具は、いまの一覧にありません。" : `持っている数は、送る前が ${attempt.ownedBefore} 個、いまが ${owned} 個です。`;
  return `「${attempt.name}」を買えたかどうか、まだ分かっていません。${count}${SAFE_RESEND}`;
}

/**
 * 家具を買う。成功でも失敗でも一覧と残高を読み直し、分かったことだけを文にする。
 * settled が false のときは結果が分からない。呼び出す側は attempt を捨てず、やり直しに同じものを使う
 */
export async function buyFurniture(
  attempt: PurchaseAttempt,
  call: () => PromiseLike<CallResult>,
  reload: () => Promise<ShopState | null>,
): Promise<{ settled: boolean; message: string }> {
  let result: CallResult;
  try {
    result = await call();
  } catch {
    result = { error: {} };
  }
  const state = await reload();
  const item = state?.items.find((i) => i.id === attempt.itemId);

  if (!result.error) {
    // 使ったコインは、DB が記録した値段を出す（確認の後に値段が変わっていることがあるため）
    const paid = parseCoinValue((result.data as { price?: unknown } | null | undefined)?.price);
    const done = `「${attempt.name}」を${paid === null ? "" : ` ${formatCoins(paid)} コインで`}買いました。部屋の画面で枠に置く操作ができます。`;
    if (!state) return { settled: true, message: `${done}ただし、${STALE}` };
    const now = [
      item ? `持っている数は ${item.owned} 個` : null,
      state.balance === null ? null : `残りのコインは ${formatCoins(state.balance)} `,
    ].filter((part) => part !== null);
    return { settled: true, message: now.length > 0 ? `${done}${now.join("、")}です。` : done };
  }

  const known = furnitureErrorMessage(result.error.message);
  // ログインの確認は再送の確認より先に行われるので、前に送った分が済んでいるかはこの拒否では分からない
  if (known && !(attempt.sent && result.error.message === "not authenticated")) {
    return { settled: true, message: state ? known : `${known}${STALE}` };
  }
  if (item && !isUnresolved(attempt, item.owned)) {
    return {
      settled: true,
      message: `応答は届きませんでしたが、「${attempt.name}」は買えたようです。持っている数が ${attempt.ownedBefore} 個から ${item.owned} 個に増えています。部屋の画面で枠に置く操作ができます。`,
    };
  }
  return { settled: false, message: `${known ?? ""}${unresolvedText(attempt, state ? item?.owned : null)}` };
}
