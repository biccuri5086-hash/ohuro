// 家具のグレード・大小・品目の一覧（Issue #300。決めた内容は Issue #298。画面・環境に依存しない。Web とアプリで共有する）。
// 数値はすべて【仮】。値段・買える数・売っているか・置ける数を決めるのは DB（public.furniture_catalog と購入の関数）で、
// ここは表示用の写し。一致は tests/db/furniture-shop.test.ts で確かめる

/** グレードごとの値段と、買うのに必要なプレイヤーレベル【仮】（Issue #309）。限定の値段は 1 つずつ決めるので、ここでは持たない。限定はレベルで制限しない */
export const FURNITURE_GRADES = {
  ume: { label: "梅", price: 500, requiredPlayerLevel: 1 },
  take: { label: "竹", price: 1000, requiredPlayerLevel: 5 },
  matsu: { label: "松", price: 1500, requiredPlayerLevel: 15 },
  limited: { label: "限定", price: null, requiredPlayerLevel: 1 },
} as const;
export type FurnitureGrade = keyof typeof FURNITURE_GRADES;

/**
 * 大小ごとの、同じ品目を買える数と、部屋で使う枠の番号（両端を含む）【仮】。
 * 枠の数が置ける数になる（小さい 20 個・大きい 6 個）
 */
export const FURNITURE_SIZES = {
  small: { purchaseLimit: 5, firstSlot: 1, lastSlot: 20 },
  large: { purchaseLimit: 1, firstSlot: 21, lastSlot: 26 },
} as const;
export type FurnitureSize = keyof typeof FURNITURE_SIZES;

/** 家具の種類【仮】。大小はグレードが違っても同じ。artIds は art/furniture.json の id（のれんは 3 枚で 1 つの家具） */
export const FURNITURE_KINDS = [
  { kind: "rotenburo", name: "露天風呂", size: "large", artIds: ["rotenburo"] },
  { kind: "senmendai", name: "洗面台", size: "large", artIds: ["senmendai"] },
  { kind: "rattan_chair", name: "籐のいす", size: "large", artIds: ["rattan-chair"] },
  { kind: "tansu", name: "たんす", size: "large", artIds: ["tansu"] },
  { kind: "bookshelf", name: "本棚", size: "large", artIds: ["bookshelf"] },
  { kind: "chabudai", name: "ちゃぶ台", size: "large", artIds: ["chabudai"] },
  { kind: "furoisu", name: "風呂いす", size: "small", artIds: ["furoisu"] },
  { kind: "kago", name: "脱衣かご", size: "small", artIds: ["kago"] },
  { kind: "andon", name: "行灯", size: "small", artIds: ["andon"] },
  { kind: "hanakazari", name: "花かざり", size: "small", artIds: ["hanakazari"] },
  { kind: "noren", name: "のれん", size: "small", artIds: ["noren-rod", "noren-left", "noren-right"] },
  { kind: "marumado", name: "丸窓", size: "small", artIds: ["marumado"] },
] as const satisfies readonly { kind: string; name: string; size: FurnitureSize; artIds: readonly string[] }[];
export type FurnitureKind = (typeof FURNITURE_KINDS)[number]["kind"];

/** いま売っている品目。最初は梅だけ（竹・松・限定は、絵ができてから DB とここに足す） */
export const FURNITURE_ITEMS = FURNITURE_KINDS.map(({ kind, name, size }) => ({
  id: `furniture_${kind}_ume`,
  name: `${FURNITURE_GRADES.ume.label}の${name}`,
  kind,
  grade: "ume" as const,
  size,
  price: FURNITURE_GRADES.ume.price,
}));

/** 開発用の仮の家具（Issue #163）。売らない。すでにある配置（枠 1〜20）をそのまま残せるように、小さい家具として扱う */
export const PLACEHOLDER_FURNITURE_IDS = ["furniture_01", "furniture_02", "furniture_03", "furniture_04"] as const;

/**
 * 購入の冪等キーの形。DB の関数 public.purchase_furniture と同じ。
 * 「買う」操作 1 回につき 1 つ作り（UUID など）、通信の失敗でやり直すときは同じキーを使う
 */
export function isValidFurniturePurchaseKey(raw: unknown): raw is string {
  return typeof raw === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(raw);
}
