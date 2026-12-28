import { HOME_COORDINATE_MAX, HOME_COORDINATE_MIN } from "./home-layout";

import { FURNITURE_SIZES, type FurnitureSize } from "./furniture";

export class HomeCapacityError extends Error {}

export type OwnedFurniture = { id: string; itemId: string; name: string; size: FurnitureSize };
export type Placement = { slot: number; id: string; x: number; y: number };
export type HomeData = { owned: OwnedFurniture[]; placed: Placement[]; pet: { id: string; name: string } };
export type HomeSource = {
  read(): Promise<HomeData>;
  place(item: OwnedFurniture, x: number, y: number, current: HomeData): Promise<HomeData>;
  remove(placement: Placement): Promise<HomeData>;
};
export function coordinateFromTouch(offset: number, size: number): number {
  return Math.round(Math.max(HOME_COORDINATE_MIN, Math.min(HOME_COORDINATE_MAX, offset / size * HOME_COORDINATE_MAX)));
}

export function availableSlot(placed: Placement[], size: FurnitureSize): number | null {
  const slots = new Set(placed.map((entry) => entry.slot));
  const { firstSlot, lastSlot } = FURNITURE_SIZES[size];
  for (let slot: number = firstSlot; slot <= lastSlot; slot++) {
    if (!slots.has(slot)) return slot;
  }
  return null;
}
