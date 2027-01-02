// 無料ガチャの品目と設定値（Issue #382。DECISIONS.md D-380-1・D-384-1・D-392-1。画面・環境に依存しない）。
// 数値はすべて【仮】。費用・率・かけら・天井を決めるのは DB（public.gacha_settings と public.gacha_pool と抽選の関数）で、
// ここは表示用の写し。一致は tests/db/free-gacha.test.ts で確かめる。率は DB の排出の表（ログインした全員が読める）から計算する

/** 費用・回数・かけら【仮】 */
export const GACHA_SETTINGS = {
  singleCost: 1000,
  tenCost: 10000,
  /** 10 連で出る数。最後の 1 つは ★2 以上の装飾 */
  tenResults: 11,
  /** 天井: この回数ごとに、★3 のお湯わらし 1 体か装飾 1 点を選べる */
  pityPulls: 100,
  /** かぶりのかけら（★ごと） */
  shards: { 1: 1, 2: 5, 3: 10 },
  /** 交換に要るかけら。お湯わらしは交換できない */
  exchange: { decorStar1: 10, decorStar2: 50, costume: 150 },
} as const;

/** 1 回の操作で引ける回数の指定（1 回か 10 連） */
export type GachaPullCount = 1 | 10;

/** 装飾のテーマ 6 つ（D-384-1）。名前と識別子は【仮】 */
export const GACHA_DECOR_THEMES = [
  { theme: "kingyo", label: "金魚" },
  { theme: "sakura", label: "さくら" },
  { theme: "tsukiusagi", label: "月うさぎ" },
  { theme: "yukimi", label: "雪見" },
  { theme: "awashizuku", label: "あわしずく" },
  { theme: "yuzu", label: "ゆず" },
] as const;

/** テーマごとの 9 品と★（D-384-1。背景は D-392-1） */
export const GACHA_DECOR_PARTS = [
  { part: "yubune", label: "湯船", stars: 2 },
  { part: "futon", label: "敷き布団", stars: 2 },
  { part: "senmendai", label: "洗面台", stars: 2 },
  { part: "zaisu", label: "座椅子", stars: 2 },
  { part: "haikei", label: "背景", stars: 2 },
  { part: "chabudai", label: "ちゃぶ台", stars: 1 },
  { part: "tansu", label: "たんす", stars: 1 },
  { part: "noren", label: "のれん", stars: 1 },
  { part: "andon", label: "行灯", stars: 1 },
] as const;

/** 装飾 54 点（家具 48 点と背景 6 点） */
export const GACHA_DECORATIONS = GACHA_DECOR_THEMES.flatMap(({ theme, label }) =>
  GACHA_DECOR_PARTS.map((p) => ({ id: `decor_${theme}_${p.part}`, name: `${label}の${p.label}`, stars: p.stars })),
);

/** 衣装 5 着（★2。D-286-2） */
export const GACHA_COSTUMES = [
  { id: "costume_yunosuke_cape", name: "湯上がりケープ", stars: 2 },
  { id: "costume_yunosuke_haori", name: "湯宿の若だんな羽織", stars: 2 },
  { id: "costume_ryuusei_hagoromo", name: "天の川の羽衣", stars: 2 },
  { id: "costume_furopen_happi", name: "番台さんのはっぴ", stars: 2 },
  { id: "costume_yugekitsune_yukata", name: "湯の花ゆかた", stars: 2 },
] as const;

/** 冪等キー（同じ操作の二重実行を防ぐ）。DB の check（1〜100 文字）と同じ。呼び出す側が決める */
export function isValidGachaIdempotencyKey(raw: unknown): raw is string {
  return typeof raw === "string" && raw.length >= 1 && raw.length <= 100;
}
