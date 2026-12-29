// マイホーム配置の設定値【仮】（Issue #165・#300）。DB の設定関数と同じ範囲を使う。
import { FURNITURE_SIZES } from "./furniture";

export const HOME_COORDINATE_MIN = 0;
export const HOME_COORDINATE_MAX = 1000;
/**
 * 枠の番号の最大で、大小を合わせて置ける数（小さい 20 個 + 大きい 6 個）。
 * 家具は大小ごとに決まった枠（FURNITURE_SIZES）にだけ置ける。違う枠は DB が拒否する
 */
export const HOME_FURNITURE_MAX = Math.max(...Object.values(FURNITURE_SIZES).map((s) => s.lastSlot));

export function isHomeCoordinate(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value)
    && value >= HOME_COORDINATE_MIN && value <= HOME_COORDINATE_MAX;
}

export function isHomeFurnitureSlot(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value)
    && value >= 1 && value <= HOME_FURNITURE_MAX;
}
