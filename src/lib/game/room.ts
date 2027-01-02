// 部屋の枠（Issue #395。DECISIONS.md D-392-1）と、画面の上の位置。画面・環境に依存しない。
// 枠の数・割り当て・位置はすべて【仮】。どの品目がどの枠に置けるかを決めるのは DB（public.room_item_types と place_room_item）。
// 枠の一覧が DB と同じことは tests/db/room-slots.test.ts で確かめる

/** 背景の絵の大きさ（元の絵。D-397-1）と、壁と床の境目の高さ。枠の位置はこの座標で書く */
export const ROOM_CANVAS = { width: 1536, height: 1024, floorY: 660 } as const;

type Box = { x: number; y: number; w: number; h: number };

/**
 * 大きい枠 8・小物 3・背景 1【仮】。box は部屋の上の位置（背景の枠は部屋の全体なので持たない）。
 * 壁に掛ける物は上、奥の床に置く物は中、手前の床に置く物は下にして、枠どうしを重ねない
 */
export const ROOM_SLOTS = [
  { slot: "yubune", type: "yubune", label: "湯船", box: { x: 1100, y: 420, w: 400, h: 300 } },
  { slot: "futon", type: "futon", label: "敷き布団", box: { x: 30, y: 750, w: 370, h: 240 } },
  { slot: "senmendai", type: "senmendai", label: "洗面台", box: { x: 370, y: 440, w: 260, h: 280 } },
  { slot: "zaisu", type: "zaisu", label: "座椅子", box: { x: 990, y: 750, w: 250, h: 240 } },
  { slot: "chabudai", type: "chabudai", label: "ちゃぶ台", box: { x: 660, y: 750, w: 300, h: 240 } },
  { slot: "tansu", type: "tansu", label: "たんす", box: { x: 50, y: 440, w: 280, h: 280 } },
  { slot: "noren", type: "noren", label: "のれん", box: { x: 618, y: 60, w: 300, h: 260 } },
  { slot: "andon", type: "andon", label: "行灯", box: { x: 670, y: 460, w: 180, h: 260 } },
  { slot: "komono_1", type: "komono", label: "小物1", box: { x: 890, y: 530, w: 190, h: 190 } },
  { slot: "komono_2", type: "komono", label: "小物2", box: { x: 435, y: 790, w: 190, h: 190 } },
  { slot: "komono_3", type: "komono", label: "小物3", box: { x: 1290, y: 790, w: 190, h: 190 } },
  { slot: "haikei", type: "haikei", label: "背景", box: null },
] as const satisfies readonly { slot: string; type: string; label: string; box: Box | null }[];

export type RoomSlotDef = (typeof ROOM_SLOTS)[number];
export type RoomSlotId = RoomSlotDef["slot"];
