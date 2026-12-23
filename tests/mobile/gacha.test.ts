import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { previewGachaCost, previewGachaSource } from "../../mobile/src/shared/gachaPreview";
import { GACHA_COST_COINS } from "../../src/lib/game/gacha";

describe("無料ガチャの固定応答見本", () => {
  it("既存の仮コストを使い、消費や抽選を実行せず固定の結果を返す", async () => {
    expect(previewGachaCost).toBe(GACHA_COST_COINS);
    const source = previewGachaSource("success");
    const first = await source.draw();
    expect(first).toEqual({ status: "success", balance: 60, result: { name: "あさひぎつね", rarity: "R", art: "asahigitsune" } });
    expect(await source.draw()).toEqual(first);
    expect(await previewGachaSource("furniture").draw()).toMatchObject({ status: "success", result: { name: "風呂いす" } });
  });
  it("ログイン後のガチャ入口から見本画面を表示する", () => {
    const app = readFileSync(new URL("../../mobile/App.tsx", import.meta.url), "utf8");
    expect(app).toContain('onPress={() => setTab("gacha")}');
    expect(app.indexOf("<GachaScreen")).toBeGreaterThan(app.indexOf("<LoginScreen"));
  });
  it("残高不足と通信失敗を区別する", async () => {
    expect(await previewGachaSource("insufficient").draw()).toEqual({ status: "insufficient", balance: 0 });
    expect(await previewGachaSource("network").draw()).toEqual({ status: "network" });
  });
});
