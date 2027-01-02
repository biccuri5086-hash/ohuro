import { describe, expect, it } from "vitest";
import { changeRoom, parseRoom, roomChoices, roomErrorMessage, type RoomState } from "@/lib/app/room";
import { ROOM_CANVAS, ROOM_SLOTS } from "@/lib/game/room";

const types = [
  { item_id: "furniture_kago_ume", slot_type: "komono", items: { name: "梅の脱衣かご" } },
  { item_id: "furniture_andon_ume", slot_type: "andon", items: { name: "梅の行灯" } },
];
const owned = [{ item_id: "furniture_kago_ume" }, { item_id: "furniture_kago_ume" }];
const placements = [{ slot: "komono_1", user_items: { item_id: "furniture_kago_ume" } }];
const state = parseRoom(types, owned, placements)!;
const slot = (id: string) => ROOM_SLOTS.find((s) => s.slot === id)!;

describe("部屋の読み込みと選べる物", () => {
  it("持っている物だけを並べ、置いている数を数える", () => {
    expect(state.items).toEqual([{ id: "furniture_kago_ume", name: "梅の脱衣かご", type: "komono", owned: 2 }]);
    expect(roomChoices(state, slot("komono_1"))).toMatchObject([{ used: 1, here: true, available: false }]);
    expect(roomChoices(state, slot("komono_2"))).toMatchObject([{ used: 1, here: false, available: true }]);
    expect(roomChoices(state, slot("andon"))).toEqual([]);
  });

  it("持っている分を使い切ったら、ほかの枠では選べない", () => {
    const full: RoomState = { ...state, placed: { komono_1: "furniture_kago_ume", komono_2: "furniture_kago_ume" } };
    expect(roomChoices(full, slot("komono_3"))).toMatchObject([{ used: 2, available: false }]);
  });

  it("形がおかしい行は、読めなかったことにする", () => {
    expect(parseRoom([{ item_id: "x", slot_type: "andon", items: null }], [], [])).toBeNull();
    expect(parseRoom(types, [{}], [])).toBeNull();
    expect(parseRoom(types, owned, [{ slot: "no_such", user_items: { item_id: "a" } }])).toBeNull();
    expect(parseRoom(types, owned, [{ slot: "andon", user_items: null }])).toBeNull();
  });
});

describe("置く・外すの結果", () => {
  const reload = async () => state;

  it("成功して読み直せたら、何も出さない", async () => {
    expect(await changeRoom(async () => ({ error: null }), reload)).toBeNull();
  });

  it("DB の拒否は文にし、通信の失敗は分からないと伝える。読み直せないときも伝える", async () => {
    expect(await changeRoom(async () => ({ error: { message: "item not owned" } }), reload)).toBe(roomErrorMessage("item not owned"));
    expect(await changeRoom(async () => { throw new Error("offline"); }, reload)).toContain("分かりません");
    expect(await changeRoom(async () => ({ error: null }), async () => null)).toContain("読み込めませんでした");
  });
});

describe("枠の位置【仮】", () => {
  const boxes = ROOM_SLOTS.flatMap((s) => (s.box ? [{ slot: s.slot, ...s.box }] : []));

  it("背景のほかの 11 枠は、部屋の中に収まり、重ならない", () => {
    expect(boxes).toHaveLength(11);
    for (const a of boxes) {
      expect(a.x >= 0 && a.y >= 0 && a.x + a.w <= ROOM_CANVAS.width && a.y + a.h <= ROOM_CANVAS.height).toBe(true);
      for (const b of boxes) {
        if (a.slot >= b.slot) continue;
        const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        expect(overlap, `${a.slot} と ${b.slot}`).toBe(false);
      }
    }
  });
});
