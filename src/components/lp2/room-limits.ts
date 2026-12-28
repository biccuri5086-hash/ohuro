// 「湯宿を試す」体験版で、同じ物を置ける数の上限（相談役の指定、2026-12-25）。
// 体験版だけの値で、製品版で置ける数は未確定。
const MAX_TWO: readonly string[] = ["marumado", "andon", "hanakazari", "kago"];

/** 丸窓・行灯・花飾り・脱衣かごは2個、ほかの家具とお湯わらしは1個まで。 */
export const maxOf = (kind: string): number => (MAX_TWO.includes(kind) ? 2 : 1);

export const isFull = (items: readonly { kind: string }[], kind: string): boolean =>
  items.filter((it) => it.kind === kind).length >= maxOf(kind);
