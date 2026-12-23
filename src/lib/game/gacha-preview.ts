import { GACHA_COST_COINS } from "./gacha";

// 固定の応答見本。抽選・消費・付与のいずれも実行しない。
export const previewGachaCost = GACHA_COST_COINS;
const previewStartingBalance = GACHA_COST_COINS * 3;
// 応答の固定見本をコストの仮設定に合わせる。実際の残高の計算・減算は行わない。
const previewResultBalance = previewStartingBalance - previewGachaCost;
const previewInsufficientBalance = 0;
export type PreviewScenario = "success" | "furniture" | "insufficient" | "network";

export type GachaResponse =
  | { status: "success"; balance: number; result: { name: string; rarity: string; art: "asahigitsune" | "furoisu" } }
  | { status: "insufficient"; balance: number }
  | { status: "network" };

export interface GachaSource {
  initialBalance: number;
  draw(): Promise<GachaResponse>;
}

const responses: Record<PreviewScenario, GachaResponse> = {
  success: { status: "success", balance: previewResultBalance, result: { name: "あさひぎつね", rarity: "R", art: "asahigitsune" } },
  furniture: { status: "success", balance: previewResultBalance, result: { name: "風呂いす", rarity: "N", art: "furoisu" } },
  insufficient: { status: "insufficient", balance: previewInsufficientBalance },
  network: { status: "network" },
};

export function previewGachaSource(scenario: PreviewScenario): GachaSource {
  return {
    initialBalance: scenario === "insufficient" ? previewInsufficientBalance : previewStartingBalance,
    draw: async () => responses[scenario],
  };
}
