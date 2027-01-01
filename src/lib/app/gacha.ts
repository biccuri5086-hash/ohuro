// アプリのガチャ画面の表示と、引く・交換する・受け取る操作の流れ（Issue #398）。画面に依存しない処理だけを置く。
//  - 抽選・費用・結果・引けたかを決めるのは DB。ここは DB から読んだ値を表にし、文にするだけで、費用や率を写して持たない
//  - 冪等キーは「確認して送る」操作 1 回に 1 つ。結果が分からないときは同じキーのまま残し、もう一度送っても二重に引かれないようにする
//  - 急がせる言い方や、当たりやすさをあおる言い方はしない
import { formatCoins, parseCoinValue } from "./coins";
import { newPurchaseKey } from "./furniture";

export type GachaKind = "pet" | "costume" | "furniture";

/** 排出の表の品目 1 つと、本人が持っているか */
export type GachaItem = { id: string; name: string; kind: GachaKind; stars: number; weight: number; owned: boolean };

/** 本人の状態と、DB が決めた費用・回数（public.my_gacha_status） */
export type GachaStatus = {
  shards: number;
  totalPulls: number;
  pityClaimsAvailable: number;
  pullsUntilNextClaim: number;
  singleCost: number;
  tenCost: number;
  tenResults: number;
  pityPulls: number;
  exchangeDecorStar1: number;
  exchangeDecorStar2: number;
  exchangeCostume: number;
};

/** 画面が DB から読んだ状態。balance は読めなかったときだけ null（0 と取り違えない） */
export type GachaState = { items: GachaItem[]; status: GachaStatus; balance: number | null };

export type GachaResult = { position: number; itemId: string; name: string; stars: number; duplicate: boolean; shards: number };

/** 送る操作 1 回分。やり直しでもキーを変えない */
export type GachaAttempt = { key: string; sent: boolean } & (
  | { type: "pull"; count: 1 | 10; cost: number; results: number }
  | { type: "exchange"; itemId: string; name: string; cost: number }
  | { type: "pity"; itemId: string; name: string }
);

type CallResult = { data?: unknown; error: { message?: string } | null };

const KIND_LABELS: Record<GachaKind, string> = { pet: "お湯わらし", costume: "衣装", furniture: "装飾" };
export const gachaKindLabel = (kind: GachaKind): string => KIND_LABELS[kind];
export const starsText = (stars: number): string => `★${stars}`;

const isKind = (v: unknown): v is GachaKind => v === "pet" || v === "costume" || v === "furniture";

/** 排出の表の行（品目を埋め込んだもの）と所持品の行から、一覧を作る。読めない行があれば null（少ない表で率を出さない） */
export function parseGachaItems(
  poolRows: readonly { item_id: unknown; weight: unknown; items: unknown }[],
  ownedRows: readonly { item_id: unknown }[],
): GachaItem[] | null {
  const owned = new Set(ownedRows.map((r) => String(r.item_id)));
  const items: GachaItem[] = [];
  for (const row of poolRows) {
    const master = (Array.isArray(row.items) ? row.items[0] : row.items) as { name?: unknown; kind?: unknown; rarity_tier?: unknown } | null;
    const weight = parseCoinValue(row.weight);
    const stars = parseCoinValue(master?.rarity_tier);
    if (!master || typeof master.name !== "string" || !isKind(master.kind) || weight === null || weight <= 0 || stars === null) return null;
    const id = String(row.item_id);
    items.push({ id, name: master.name, kind: master.kind, stars, weight, owned: owned.has(id) });
  }
  // ★の高い順、同じ★は種類ごと
  const order: Record<GachaKind, number> = { pet: 0, costume: 1, furniture: 2 };
  return items.sort((a, b) => b.stars - a.stars || order[a.kind] - order[b.kind] || (a.id < b.id ? -1 : 1));
}

/** public.my_gacha_status の応答。1 つでも読めなければ null */
export function parseGachaStatus(data: unknown): GachaStatus | null {
  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null | undefined;
  if (!row) return null;
  const columns = {
    shards: "shards",
    totalPulls: "total_pulls",
    pityClaimsAvailable: "pity_claims_available",
    pullsUntilNextClaim: "pulls_until_next_claim",
    singleCost: "single_cost",
    tenCost: "ten_cost",
    tenResults: "ten_results",
    pityPulls: "pity_pulls",
    exchangeDecorStar1: "exchange_decor_star1",
    exchangeDecorStar2: "exchange_decor_star2",
    exchangeCostume: "exchange_costume",
  } as const satisfies Record<keyof GachaStatus, string>;
  const out = {} as GachaStatus;
  for (const [key, column] of Object.entries(columns) as [keyof GachaStatus, string][]) {
    const value = parseCoinValue(row[column]);
    if (value === null) return null;
    out[key] = value;
  }
  return out;
}

/** 10 連の最後の 1 つの対象（★2 以上の装飾。DB の pull_gacha と同じ条件。一致は tests/db/gacha-app.test.ts で確かめる） */
export const isLastDrawTarget = (item: GachaItem): boolean => item.kind === "furniture" && item.stars >= 2;

/** 率（%）を小数第 3 位まで。丸めたときは「約」を付ける */
export function formatRate(weight: number, total: number): string {
  if (total <= 0) return "0%";
  const percent = (weight * 100) / total;
  const rounded = Math.round(percent * 1000) / 1000;
  return `${Math.abs(rounded - percent) > 1e-9 ? "約 " : ""}${rounded}%`;
}

export type OddsGroup = { label: string; count: number; each: string; sum: string };
export type OddsRow = { item: GachaItem; rate: string };

/** 排出率の表。last が true なら、10 連の最後の 1 つ（対象だけで割り直す） */
export function gachaOdds(items: readonly GachaItem[], last: boolean): { groups: OddsGroup[]; rows: OddsRow[] } {
  const targets = last ? items.filter(isLastDrawTarget) : items;
  const total = targets.reduce((sum, i) => sum + i.weight, 0);
  const groups = new Map<string, GachaItem[]>();
  for (const item of targets) {
    const label = `${starsText(item.stars)} ${gachaKindLabel(item.kind)}`;
    groups.set(label, [...(groups.get(label) ?? []), item]);
  }
  return {
    groups: [...groups].map(([label, list]) => {
      const weights = [...new Set(list.map((i) => i.weight))];
      return {
        label,
        count: list.length,
        each: weights.length === 1 ? formatRate(weights[0]!, total) : "品目ごと",
        sum: formatRate(list.reduce((sum, i) => sum + i.weight, 0), total),
      };
    }),
    rows: targets.map((item) => ({ item, rate: formatRate(item.weight, total) })),
  };
}

/** かけらで交換できる品（衣装と装飾のうち、持っていないもの） */
export const exchangeChoices = (items: readonly GachaItem[]) => items.filter((i) => !i.owned && i.kind !== "pet");

/** 天井で選べる品（★3 のお湯わらしと装飾のうち、持っていないもの） */
export const pityChoices = (items: readonly GachaItem[]) =>
  items.filter((i) => !i.owned && (i.kind === "furniture" || (i.kind === "pet" && i.stars === 3)));

export function exchangeCost(item: GachaItem, status: GachaStatus): number {
  if (item.kind === "costume") return status.exchangeCostume;
  return item.stars === 1 ? status.exchangeDecorStar1 : status.exchangeDecorStar2;
}

/** 引くボタンを押せないときの理由（null なら押せる） */
export function cannotPullReason(cost: number, balance: number | null): string | null {
  if (balance === null) return "持っているコインを読み込めていないので、いまは引けません。";
  if (balance < cost) return `コインが ${formatCoins(cost - balance)} 足りないので、いまは引けません。`;
  return null;
}

export function newPullAttempt(count: 1 | 10, status: GachaStatus): GachaAttempt {
  return {
    type: "pull",
    key: newPurchaseKey(),
    sent: false,
    count,
    cost: count === 10 ? status.tenCost : status.singleCost,
    results: count === 10 ? status.tenResults : 1,
  };
}

export function newExchangeAttempt(item: GachaItem, status: GachaStatus): GachaAttempt {
  return { type: "exchange", key: newPurchaseKey(), sent: false, itemId: item.id, name: item.name, cost: exchangeCost(item, status) };
}

export function newPityAttempt(item: GachaItem): GachaAttempt {
  return { type: "pity", key: newPurchaseKey(), sent: false, itemId: item.id, name: item.name };
}

/** 呼ぶ DB の関数と、送る値。利用者・値段・結果は送らない */
export function gachaCall(attempt: GachaAttempt): { fn: string; args: Record<string, string | number> } {
  switch (attempt.type) {
    case "pull":
      return { fn: "pull_my_gacha", args: { p_count: attempt.count, p_idempotency_key: attempt.key } };
    case "exchange":
      return { fn: "exchange_my_gacha_item", args: { p_item_id: attempt.itemId, p_idempotency_key: attempt.key } };
    case "pity":
      return { fn: "claim_my_gacha_pity", args: { p_item_id: attempt.itemId, p_idempotency_key: attempt.key } };
  }
}

/** 確認の表示の見出しと本文。balance は引くときだけ使う */
export function gachaConfirm(attempt: GachaAttempt, status: GachaStatus, balance: number | null): { title: string; text: string; action: string } {
  if (attempt.type === "pull") {
    const after = balance === null ? "" : `持っているコインは ${formatCoins(balance)} で、引くと残りは ${formatCoins(balance - attempt.cost)} です。`;
    const last = attempt.count === 10 ? "最後の 1 つは、★2 以上の装飾から出ます。" : "";
    return {
      title: attempt.count === 10 ? "10連を引きますか？" : "1回引きますか？",
      text: `${formatCoins(attempt.cost)} コインで ${attempt.results} 個出ます。${last}${after}`,
      action: "コインを使って引く",
    };
  }
  if (attempt.type === "exchange") {
    return {
      title: `${attempt.name}と交換しますか？`,
      text: `かけら ${formatCoins(attempt.cost)} 個を使います。持っているかけらは ${formatCoins(status.shards)} 個で、交換すると残りは ${formatCoins(status.shards - attempt.cost)} 個です。`,
      action: "かけらを使って交換する",
    };
  }
  return { title: `${attempt.name}を受け取りますか？`, text: "選んだ後に、別の品へ変えることはできません。", action: "受け取る" };
}

/** pull_my_gacha の応答を、出た順の一覧にする。読めなければ null */
export function parseGachaResults(data: unknown, items: readonly GachaItem[]): GachaResult[] | null {
  if (!Array.isArray(data) || data.length === 0) return null;
  const names = new Map(items.map((i) => [i.id, i.name]));
  const results: GachaResult[] = [];
  for (const raw of data as Record<string, unknown>[]) {
    const position = parseCoinValue(raw?.position);
    const stars = parseCoinValue(raw?.stars);
    const shards = parseCoinValue(raw?.shards);
    if (position === null || stars === null || shards === null || typeof raw.item_id !== "string" || typeof raw.duplicate !== "boolean") return null;
    results.push({ position, itemId: raw.item_id, name: names.get(raw.item_id) ?? "名前を読み込めませんでした", stars, duplicate: raw.duplicate, shards });
  }
  return results.sort((a, b) => a.position - b.position);
}

const NOTHING_CHANGED = "コインもかけらも減っていません。";

/** DB の関数が拒否したときの文言。それ以外（通信エラーなど）は null */
export function gachaErrorMessage(message: string | undefined): string | null {
  switch (message) {
    case "insufficient coins":
      return `コインが足りないため、引けませんでした。${NOTHING_CHANGED}`;
    case "insufficient shards":
      return `かけらが足りないため、交換できませんでした。${NOTHING_CHANGED}`;
    case "already owned":
      return `もう持っている品です。${NOTHING_CHANGED}`;
    case "no pity claim available":
      return `いまは受け取れる回数がありません。${NOTHING_CHANGED}`;
    case "item not exchangeable":
    case "item not selectable":
      return `この品は選べません。${NOTHING_CHANGED}`;
    case "gacha pool is empty":
      return `ガチャの準備ができていません。${NOTHING_CHANGED}`;
    case "invalid pull count":
    case "invalid idempotency key":
    case "idempotency key already used for another request":
      return `受け付けられませんでした。${NOTHING_CHANGED}お手数ですが、もう一度やり直してください。`;
    case "not authenticated":
      return "ログインの期限が切れているようです。ログインし直してください。";
    default:
      return null;
  }
}

const STALE = "いまの状態を読み込めませんでした。「再読み込み」を押して確かめてください。";

export function gachaUnresolvedText(attempt: GachaAttempt): string {
  const what = attempt.type === "pull" ? "引けたかどうか" : `「${attempt.name}」を受け取れたかどうか`;
  return `${what}、まだ分かっていません。「同じ内容でもう一度送る」を押すと、まだのときは 1 回だけ実行し、済んでいれば同じ結果になります。二重には減りません。`;
}

/**
 * 1 回分の操作を送る。成功でも失敗でも状態を読み直す。
 * settled が false のときは結果が分からない。呼び出す側は attempt を捨てず、やり直しに同じものを使う
 */
export async function runGachaAttempt(
  attempt: GachaAttempt,
  call: () => PromiseLike<CallResult>,
  reload: () => Promise<GachaState | null>,
  knownItems: readonly GachaItem[],
): Promise<{ settled: boolean; message: string; results: GachaResult[] | null }> {
  let result: CallResult;
  try {
    result = await call();
  } catch {
    result = { error: {} };
  }
  const state = await reload();
  const stale = state ? "" : STALE;

  if (!result.error) {
    if (attempt.type === "pull") {
      const results = parseGachaResults(result.data, state?.items ?? knownItems);
      if (!results) return { settled: false, message: gachaUnresolvedText(attempt), results: null };
      return { settled: true, message: `${results.length} 個出ました。${stale}`, results };
    }
    const done = attempt.type === "exchange" ? "と交換しました。" : "を受け取りました。";
    return { settled: true, message: `「${attempt.name}」${done}${stale}`, results: null };
  }

  const known = gachaErrorMessage(result.error.message);
  // ログインの確認は再送の確認より先に行われるので、前に送った分が済んでいるかはこの拒否では分からない
  if (known && !(attempt.sent && result.error.message === "not authenticated")) {
    return { settled: true, message: `${known}${stale}`, results: null };
  }
  if (attempt.type !== "pull" && state?.items.find((i) => i.id === attempt.itemId)?.owned) {
    return { settled: true, message: `応答は届きませんでしたが、「${attempt.name}」は持ち物に入っています。`, results: null };
  }
  return { settled: false, message: `${known ?? ""}${gachaUnresolvedText(attempt)}`, results: null };
}
