// マイホーム配置の設定値【仮】（Issue #165）。DB の設定関数と同じ範囲を使う。
export const HOME_COORDINATE_MIN = 0;
export const HOME_COORDINATE_MAX = 1000;
export const HOME_FURNITURE_MAX = 20;

export function isHomeCoordinate(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value)
    && value >= HOME_COORDINATE_MIN && value <= HOME_COORDINATE_MAX;
}

export function isHomeFurnitureSlot(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value)
    && value >= 1 && value <= HOME_FURNITURE_MAX;
}
