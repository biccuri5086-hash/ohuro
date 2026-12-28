import { STARTER_PET_ID } from "./growth";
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

export function roomPetId(party: readonly string[] | null): string {
  return party?.[0] ?? STARTER_PET_ID;
}

export function homeSource(storage: {
  read(): Promise<HomeData>;
  save(placement: Placement, moving: boolean): Promise<void>;
  remove(placement: Placement): Promise<void>;
}): HomeSource {
  return {
    read: storage.read,
    async place(item, x, y, current) {
      const owned = current.owned.find(entry => entry.id === item.id);
      if (!owned) throw new Error("所持を確認できませんでした。");
      const previous = current.placed.find(entry => entry.id === owned.id);
      const slot = previous?.slot ?? availableSlot(current.placed, owned.size);
      if (slot === null) throw new HomeCapacityError("full");
      await storage.save({ id: owned.id, slot, x, y }, Boolean(previous));
      return storage.read();
    },
    async remove(placement) {
      await storage.remove(placement);
      return storage.read();
    },
  };
}
