// アプリのお湯わらし（育成・編成・入浴でもらった経験値）の表示と、操作の後の読み直しの流れ（Issue #288）。画面に依存しない処理だけを置く。
//  - 経験値・レベル・節目・凸・残高・編成を決めるのは DB。ここは DB から読んだ値を文にするだけで、費用や次のレベルは表示用の写し（../game/growth）で計算する
//  - ★は出さない（ゆのすけの★は未定。D-286-1 の保留）
//  - バトルができるまで、レベルと凸は数字だけ。「強くなった」と言わない（D-286-3）
import {
  PET_MILESTONE_STEP,
  PET_PARTY_SIZE,
  STARTER_PET_ID,
  YUNOSUKE_AWAKENING_BATHS,
  petExpToNext,
  petLevelFor,
  petMilestoneCost,
  petMilestoneState,
  petTotalExpFor,
} from "../game/growth";
import { MATERIALS, type MaterialId } from "../game/materials";
import { LEVEL_CAP_TEXT } from "./affection";
import { formatCoins, parseCoinValue } from "./coins";

/** public.user_pets の 1 行に、アイテムのマスタの名前を足したもの */
export type Pet = {
  item_id: string;
  name: string;
  exp: number;
  level: number;
  milestone_cleared: number;
  awakening: number;
};

/** 画面が DB から読んだ状態。balance は読めなかったときだけ null（0 と取り違えない） */
export type PetsState = {
  pets: Pet[];
  /** いまの編成（自動で入った子も含む） */
  party: string[];
  /** 自分で編成を選んだことがあるか。無ければ自動で入っている */
  partyChosen: boolean;
  balance: number | null;
  /** 持っている素材の数。読めなかったときだけ null */
  materials: OwnedMaterials | null;
  /** お湯わらしごとの、好感度の段階から決まるレベル上限（Issue #346）。読めなかったときだけ null（そのときは上限の案内を出さない） */
  levelCaps?: Record<string, number> | null;
};

export type OwnedMaterials = Partial<Record<MaterialId, number>>;

/** 節目に要る素材 1 種類 */
export type MaterialNeed = { id: MaterialId; name: string; need: number };

/** public.user_materials の本人の行から、持っている数を作る。行の無い素材は 0。読めない数があれば null */
export function ownedMaterials(rows: readonly { material_id: unknown; quantity: unknown }[]): OwnedMaterials | null {
  const owned: OwnedMaterials = Object.fromEntries(MATERIALS.map(({ id }) => [id, 0]));
  for (const row of rows) {
    const quantity = parseCoinValue(row.quantity);
    if (quantity === null) return null;
    owned[String(row.material_id) as MaterialId] = quantity;
  }
  return owned;
}

export function ownedMaterialsText(owned: OwnedMaterials | null): string {
  if (owned === null) return "持っている素材: 読み込めませんでした";
  return `持っている素材: ${MATERIALS.map(({ id, name }) => `${name} ${formatCoins(owned[id] ?? 0)} 個`).join("・")}`;
}

type CallResult = { error: { message?: string } | null };

/** 名前が読めない子の呼び方 */
const UNKNOWN_PET_NAME = "お湯わらし";

export function petName(names: ReadonlyMap<string, string>, itemId: string): string {
  return names.get(itemId) ?? UNKNOWN_PET_NAME;
}

/**
 * 育成の表示。ratio は次のレベルまでの進み（0〜1）、milestone は節目に届いているときだけ。
 * levelCap（好感度の段階から決まるレベル上限。Issue #346）に届いていれば、節目のボタンを出さず、なかよしになると先へ進めると知らせる
 */
export function petGrowthView(pet: Pet, levelCap?: number | null): {
  ratio: number;
  text: string;
  milestone: { level: number; cost: number; materials: MaterialNeed[] } | null;
} {
  const milestone = pet.milestone_cleared + PET_MILESTONE_STEP;
  const state = petMilestoneState(pet.level, pet.milestone_cleared);
  if (state === "max") {
    return { ratio: 1, text: `Lv${pet.level} は、いまの最高のレベルです。`, milestone: null };
  }
  if (levelCap != null && pet.level >= levelCap) {
    return { ratio: 1, text: `Lv${pet.level} まで育ちました。${LEVEL_CAP_TEXT}。経験値は、止まっている間もたまります。`, milestone: null };
  }
  if (state === "ready") {
    const cost = petMilestoneCost(milestone);
    if (!cost) return { ratio: 1, text: `Lv${milestone} の節目です。`, milestone: null };
    const materials = MATERIALS.flatMap(({ id, name }) => {
      const need = cost.materials[id];
      return need ? [{ id, name, need }] : [];
    });
    const next = petLevelFor(pet.exp, milestone);
    const text =
      next > pet.level
        ? `Lv${milestone} の節目です。超えると、たまった経験値で Lv${next} になります。`
        : `Lv${milestone} の節目です。超えると、Lv${milestone + 1} に進めるようになります。`;
    return {
      ratio: 1,
      text: materials.length > 0 ? `${text}経験値は、止まっている間もたまります。` : text,
      milestone: { level: milestone, cost: cost.coins, materials },
    };
  }
  const needed = petExpToNext(pet.level);
  const remaining = Math.min(needed, Math.max(0, petTotalExpFor(pet.level + 1) - pet.exp));
  return {
    ratio: 1 - remaining / needed,
    text: `次の Lv${pet.level + 1} まで、あと経験値 ${remaining}`,
    milestone: null,
  };
}

/** 凸の表示。ゆのすけは入浴の回数で進む（いまの回数はアプリでは数えない） */
export function awakeningText(pet: Pet): string {
  const max = YUNOSUKE_AWAKENING_BATHS.length;
  const now = `凸 ${pet.awakening} / ${max}`;
  if (pet.item_id !== STARTER_PET_ID) return now;
  const next = YUNOSUKE_AWAKENING_BATHS[pet.awakening];
  return next === undefined
    ? `${now}（入浴の回数で進む凸は、すべて進みました）`
    : `${now}（累計の入浴が ${next} 回で次に進みます。数えるのは 1 日 1 回までです）`;
}

/**
 * 節目のボタンの上に出す、費用と残高。コインと素材のどれかが分からない・足りないときは押せない。
 * materials は、節目に素材が要るときだけ付く（素材ごとの、要る数・持っている数・足りない数）
 */
export function milestoneCostView(
  cost: number,
  balance: number | null,
  needs: readonly MaterialNeed[] = [],
  owned: OwnedMaterials | null = null,
): { text: string; canPay: boolean; materials?: string[] } {
  const coins = coinCostView(cost, balance);
  if (needs.length === 0) return coins;
  const materials = needs.map(({ id, name, need }) => {
    const want = `${name} ${formatCoins(need)} 個を使います。`;
    if (owned === null) return `${want}持っている数を読み込めていないので、いまは押せません。`;
    const have = owned[id] ?? 0;
    return `${want}持っている数は ${formatCoins(have)} 個です${have < need ? `（あと ${formatCoins(need - have)} 個足りません）` : ""}。`;
  });
  const enough = owned !== null && needs.every(({ id, need }) => (owned[id] ?? 0) >= need);
  return { text: coins.text, canPay: coins.canPay && enough, materials };
}

function coinCostView(cost: number, balance: number | null): { text: string; canPay: boolean } {
  if (balance === null) {
    return { text: `${formatCoins(cost)} コインを使います。持っているコインを読み込めていないので、いまは押せません。`, canPay: false };
  }
  const have = `${formatCoins(cost)} コインを使います。持っているコインは ${formatCoins(balance)} です`;
  return balance < cost
    ? { text: `${have}（あと ${formatCoins(cost - balance)} で足ります）。`, canPay: false }
    : { text: `${have}（使うと残り ${formatCoins(balance - cost)}）。`, canPay: true };
}

/** DB の関数が拒否したときの文言（break_pet_milestone・set_pet_party の raise exception）。それ以外（通信エラーなど）は null */
export function petErrorMessage(message: string | undefined): string | null {
  switch (message) {
    case "insufficient coins":
      return "コインが足りないため、超えられませんでした。コインも素材も減っていません。";
    case "insufficient materials":
      return "素材が足りないため、超えられませんでした。コインも素材も減っていません。";
    case "milestone already cleared":
      return "この節目は、もう超えています。コインも素材も、二重には減っていません。";
    case "milestone not reached":
      return "まだ節目のレベルに届いていません。コインは減っていません。";
    case "level cap reached":
      return `${LEVEL_CAP_TEXT}。コインは減っていません。`;
    case "milestone not found":
      return "この節目が見つかりませんでした。コインは減っていません。";
    case "pet not owned":
      return "持っていないお湯わらしが選ばれていました。";
    case "invalid party size":
      return `編成は 1〜${PET_PARTY_SIZE} 体で選んでください。`;
    case "party has an empty member":
    case "party has a duplicate pet":
      return "編成を保存できませんでした。選び直してください。";
    case "not authenticated":
      return "ログインの期限が切れているようです。ログインし直してください。";
    default:
      return null;
  }
}

/** 呼び出しの失敗は、例外でも error でも同じ形にする */
async function settle(call: () => PromiseLike<CallResult>): Promise<CallResult["error"]> {
  try {
    return (await call()).error;
  } catch {
    return {};
  }
}

const STALE = "いまの状態を読み込めませんでした。「読み直す」を押して確かめてください。";

/**
 * 節目を超える操作。成功でも失敗でも状態を読み直し、実際の状態に合わせた文を返す。
 * 通信エラーや再送では、DB では済んでいることがあるため、エラーだけで「失敗」と言わない
 */
export async function breakMilestone(
  pet: Pet,
  milestone: number,
  call: () => PromiseLike<CallResult>,
  reload: () => Promise<PetsState | null>,
): Promise<string> {
  const error = await settle(call);
  const state = await reload();
  const current = state?.pets.find((p) => p.item_id === pet.item_id);
  if (current && current.milestone_cleared >= milestone) {
    return `${pet.name}は Lv${milestone} の節目を超えました。いまは Lv${current.level} です。`;
  }
  const known = error && petErrorMessage(error.message);
  if (known) return state ? known : `${known}${STALE}`;
  if (!error) return `${pet.name}は Lv${milestone} の節目を超えました。ただし、${STALE}`;
  return state
    ? "うまく送れませんでした。いまの状態を読み直しました。もう一度押しても、同じ節目で二重にコインが減ることはありません。素材も同じです。"
    : `うまく送れたか分かりませんでした。${STALE}`;
}

/** 同じ子の組か（並びは、いまは意味を持たないので見ない） */
export function samePartyMembers(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id));
}

/** 編成の選択を切り替える。外せば減り、入れれば最後に足す。上限を超えるときは変えない */
export function togglePartyMember(selected: readonly string[], itemId: string): string[] {
  if (selected.includes(itemId)) return selected.filter((id) => id !== itemId);
  return selected.length >= PET_PARTY_SIZE ? [...selected] : [...selected, itemId];
}

/** 編成を選んでいるときの案内と、保存できるか。変えていないときは保存させない（自動で入る状態を、気づかずにやめさせないため） */
export function partySelectionView(selected: readonly string[], current: readonly string[]): { text: string; canSave: boolean } {
  const count = `${selected.length} / ${PET_PARTY_SIZE} 体を選んでいます。`;
  if (selected.length === 0) return { text: `${count}1 体は選んでください。`, canSave: false };
  const valid = selected.length <= PET_PARTY_SIZE;
  return {
    text: selected.length >= PET_PARTY_SIZE ? `${count}ほかの子を入れるときは、先に 1 体外してください。` : count,
    canSave: valid && !samePartyMembers(selected, current),
  };
}

/** 編成の保存。節目と同じく、読み直した実際の編成で結果を決める。saved が true なら選択中の内容を捨ててよい */
export async function saveParty(
  selected: readonly string[],
  call: () => PromiseLike<CallResult>,
  reload: () => Promise<PetsState | null>,
): Promise<{ saved: boolean; message: string }> {
  const error = await settle(call);
  const state = await reload();
  if (state?.partyChosen && samePartyMembers(state.party, selected)) return { saved: true, message: "編成を保存しました。" };
  if (!error) {
    return state
      ? { saved: true, message: "編成を保存しましたが、その後に別の編成に変わっています。いまの編成を表示しています。" }
      : { saved: true, message: `編成を保存しました。ただし、${STALE}` };
  }
  const reason = petErrorMessage(error.message) ?? "編成を保存できたか分かりませんでした。";
  return { saved: false, message: state ? `${reason}いまの編成を読み直しました。` : `${reason}${STALE}` };
}

/** 押している間の 2 回目を無視する（画面のボタンが無効になるまでの間の二度押しも防ぐ）。実行しなかったときは false */
export function singleFlight(): (action: () => Promise<void>) => Promise<boolean> {
  let running = false;
  return async (action) => {
    if (running) return false;
    running = true;
    try {
      await action();
      return true;
    } finally {
      running = false;
    }
  };
}

/** 入浴の完了の後に出す文。entry は、その記録に付いた経験値の履歴の行（無ければ null）。量は行の値だけを使う */
export function earnedExpMessage(
  entry: { amount: number; item_ids: readonly string[] } | null,
  names: ReadonlyMap<string, string>,
): string {
  if (!entry || entry.amount <= 0 || entry.item_ids.length === 0) {
    return "この入浴に付いた経験値はありません。入浴の経験値は 1 日 1 回分までです。";
  }
  const known = entry.item_ids.every((id) => names.has(id));
  const who = known ? entry.item_ids.map((id) => petName(names, id)).join("・") : "編成の子";
  return entry.item_ids.length === 1
    ? `${who}に経験値 ${entry.amount} が入りました。`
    : `${who}に、経験値が ${entry.amount} ずつ入りました。`;
}
