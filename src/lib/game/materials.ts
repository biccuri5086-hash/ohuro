// 強化素材と、素材の日替わりショップの設定値（Issue #309。画面・環境に依存しない。Web とアプリで共有する）。
// 数値はすべて【仮】（Issue #308・D-247-3）。値段・個数・上限・曜日・必要なレベルを決めるのは DB（public.material_shop_items と購入の関数）で、
// ここは表示用の写し。一致は tests/db/material-shop.test.ts で確かめる。
// 今日売っているか・今日あと何回かは、端末の時計で計算せず、DB の public.my_material_shop で読む。
// 購入の冪等キーの形は家具と同じ（furniture.ts の isValidFurniturePurchaseKey）

/** 素材（表示の順） */
export const MATERIALS = [
  { id: "yunohana", name: "湯の花" },
  { id: "yudama", name: "湯玉" },
  { id: "yunokessho", name: "湯の結晶" },
] as const;
export type MaterialId = (typeof MATERIALS)[number]["id"];

const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7] as const;

/**
 * 売り方【仮】。quantity は 1 回に買える個数、weekdays は売る曜日（1 = 月 … 7 = 日）。
 * 1 日の区切りは日本時間の朝 4 時【仮】で、曜日もその日付で決まる（水曜の 3:59 は火曜の分）
 */
export const MATERIAL_SHOP_ITEMS = [
  { materialId: "yunohana", quantity: 10, price: 500, dailyLimit: 2, weekdays: EVERY_DAY, requiredPlayerLevel: 1 },
  { materialId: "yudama", quantity: 2, price: 1000, dailyLimit: 1, weekdays: EVERY_DAY, requiredPlayerLevel: 10 },
  { materialId: "yunokessho", quantity: 1, price: 2000, dailyLimit: 1, weekdays: [3, 6], requiredPlayerLevel: 20 },
] as const satisfies readonly {
  materialId: MaterialId;
  quantity: number;
  price: number;
  dailyLimit: number;
  weekdays: readonly number[];
  requiredPlayerLevel: number;
}[];
