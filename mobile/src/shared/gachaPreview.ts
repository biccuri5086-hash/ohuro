import { GACHA_COST_COINS } from "../../../src/lib/game/gacha";

// 固定の応答見本。抽選・消費・付与のいずれも実行しない。
export const previewGachaCost = GACHA_COST_COINS;
export type PreviewScenario = "success" | "furniture" | "insufficient" | "network";

export type GachaResponse =
  | { status: "success"; balance: number; result: { name: string; rarity: string; art: "asahigitsune" | "furoisu" } }
  | { status: "insufficient"; balance: number }
  | { status: "network" };

export interface GachaSource {
  draw(): Promise<GachaResponse>;
}

const responses: Record<PreviewScenario, GachaResponse> = {
  success: { status: "success", balance: 60, result: { name: "あさひぎつね", rarity: "R", art: "asahigitsune" } },
  furniture: { status: "success", balance: 60, result: { name: "風呂いす", rarity: "N", art: "furoisu" } },
  insufficient: { status: "insufficient", balance: 0 },
  network: { status: "network" },
};

export const previewStartingBalance = 90;

export function previewGachaSource(scenario: PreviewScenario): GachaSource {
  return { draw: async () => responses[scenario] };
}
