// 部屋の画面の処理（Issue #395）。画面・環境に依存しない。
//  - 置ける物かどうか・持っている数を超えないかを決めるのは DB の関数 place_room_item で、
//    ここは読んだ内容を並べて、拒否の文言を画面の文にするだけ
import { ROOM_SLOTS, type RoomSlotDef, type RoomSlotId } from "../game/room";

export type RoomItem = { id: string; name: string; type: string; owned: number };
export type RoomState = {
  /** 枠に置ける品目のうち、持っている物 */
  items: RoomItem[];
  /** 枠ごとの、置いている品目の id */
  placed: Partial<Record<RoomSlotId, string>>;
};

type Rows = readonly Record<string, unknown>[];

/**
 * DB の行を画面の形にする。types は room_item_types（items(name) つき）、owned は本人の user_items、
 * placements は本人の room_placements（user_items(item_id) つき）。形がおかしければ null
 */
export function parseRoom(types: Rows, owned: Rows, placements: Rows): RoomState | null {
  const count = new Map<string, number>();
  for (const row of owned) {
    if (typeof row.item_id !== "string") return null;
    count.set(row.item_id, (count.get(row.item_id) ?? 0) + 1);
  }
  const items: RoomItem[] = [];
  for (const row of types) {
    const name = (row.items as { name?: unknown } | null | undefined)?.name;
    if (typeof row.item_id !== "string" || typeof row.slot_type !== "string" || typeof name !== "string") return null;
    const n = count.get(row.item_id) ?? 0;
    if (n > 0) items.push({ id: row.item_id, name, type: row.slot_type, owned: n });
  }
  items.sort((a, b) => a.id.localeCompare(b.id));
  const placed: RoomState["placed"] = {};
  for (const row of placements) {
    const slot = ROOM_SLOTS.find((s) => s.slot === row.slot);
    const itemId = (row.user_items as { item_id?: unknown } | null | undefined)?.item_id;
    if (!slot || typeof itemId !== "string") return null;
    placed[slot.slot] = itemId;
  }
  return { items, placed };
}

export type RoomChoice = RoomItem & {
  /** この枠を含めて、いま置いている数 */
  used: number;
  here: boolean;
  /** この枠に置けるか（ほかの枠で全部使っていると false） */
  available: boolean;
};

/** この枠に置ける、持っている物 */
export function roomChoices(state: RoomState, slot: RoomSlotDef): RoomChoice[] {
  const placed = Object.values(state.placed);
  return state.items
    .filter((item) => item.type === slot.type)
    .map((item) => {
      const used = placed.filter((id) => id === item.id).length;
      const here = state.placed[slot.slot] === item.id;
      return { ...item, used, here, available: !here && used < item.owned };
    });
}

type CallResult = { error: { message?: string } | null };

/** DB の関数が拒否したときの文言（place_room_item の raise exception）。それ以外（通信エラーなど）は null */
export function roomErrorMessage(message: string | undefined): string | null {
  switch (message) {
    case "item does not fit slot":
      return "この枠には置けない物です。";
    case "item not owned":
      return "この物は持っていないため、置けません。";
    case "all owned items are placed":
      return "持っている分は、すべてほかの枠に置いています。";
    case "unknown slot":
      return "この枠が見つかりませんでした。";
    case "not authenticated":
      return "ログインの期限が切れているようです。ログインし直してください。";
    default:
      return null;
  }
}

/**
 * 置く・外すを送って、成功でも失敗でも読み直す。どちらの操作も、同じ内容をもう一度送っても結果は変わらない。
 * 成功して読み直せたときは null（画面の表示で分かる）
 */
export async function changeRoom(call: () => PromiseLike<CallResult>, reload: () => Promise<RoomState | null>): Promise<string | null> {
  let result: CallResult;
  try {
    result = await call();
  } catch {
    result = { error: {} };
  }
  const state = await reload();
  const failed = result.error
    ? (roomErrorMessage(result.error.message) ?? "変えられたかどうか分かりません。部屋を確かめて、必要ならもう一度選んでください。")
    : null;
  if (state) return failed;
  return `${failed ?? ""}いまの部屋を読み込めませんでした。「再読み込み」を押して確かめてください。`;
}
