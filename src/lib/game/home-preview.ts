import { HOME_COORDINATE_MAX, HOME_COORDINATE_MIN, HOME_FURNITURE_MAX, isHomeCoordinate } from "./home-layout";

export class HomeCapacityError extends Error {}

export type OwnedFurniture = { id: string; itemId: string; name: string };
export type Placement = { slot: number; id: string; x: number; y: number };
export type HomeData = { owned: OwnedFurniture[]; placed: Placement[] };
export type HomeSource = {
  read(): Promise<HomeData>;
  place(item: OwnedFurniture, x: number, y: number, current: HomeData): Promise<HomeData>;
  remove(placement: Placement): Promise<HomeData>;
};
export const furniturePreviewArt = {
  furniture_01: "furoisu",
  furniture_02: "kago",
  furniture_03: "tansu",
  furniture_04: "marumado",
} as const;
const previewOwned: OwnedFurniture[] = [
  { id: "preview-1", itemId: "furniture_01", name: "風呂いす" },
  { id: "preview-2", itemId: "furniture_02", name: "脱衣かご" },
  { id: "preview-3", itemId: "furniture_03", name: "たんす" },
  { id: "preview-4", itemId: "furniture_04", name: "丸窓" },
];

export function coordinateFromTouch(offset: number, size: number): number {
  return Math.round(Math.max(HOME_COORDINATE_MIN, Math.min(HOME_COORDINATE_MAX, offset / size * HOME_COORDINATE_MAX)));
}

export function availableSlot(placed: Placement[]): number | null {
  const slots = new Set(placed.map((entry) => entry.slot));
  for (let slot = 1; slot <= HOME_FURNITURE_MAX; slot++) {
    if (!slots.has(slot)) return slot;
  }
  return null;
}

// 操作見本の一時データだけ。実際の所持・配置の読み書きは行わない。
export function previewHomeSource(): HomeSource {
  let placed: Placement[] = [];
  const read = async () => ({ owned: previewOwned, placed: [...placed] });
  return {
    read,
    async place(item, x, y) {
      if (!previewOwned.some((entry) => entry.id === item.id) || !isHomeCoordinate(x) || !isHomeCoordinate(y)) throw new Error("invalid preview");
      const existing = placed.find((entry) => entry.id === item.id);
      const slot = existing?.slot ?? availableSlot(placed);
      if (slot === null) throw new HomeCapacityError("full");
      placed = [...placed.filter((entry) => entry.id !== item.id), { id: item.id, slot, x, y }];
      return read();
    },
    async remove(placement) {
      placed = placed.filter((entry) => entry.id !== placement.id);
      return read();
    },
  };
}
