import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { previewGachaCost, previewGachaSource } from "../../src/lib/game/gacha-preview";
import { GACHA_COST_COINS } from "../../src/lib/game/gacha";

describe("無料ガチャの固定応答見本", () => {
  it("既存の仮コストを使い、消費や抽選を実行せず固定の結果を返す", async () => {
    expect(previewGachaCost).toBe(GACHA_COST_COINS);
    const source = previewGachaSource("success");
    const first = await source.draw();
    expect(first).toEqual({ status: "success", balance: source.initialBalance - previewGachaCost, result: { name: "あさひぎつね", rarity: "R", art: "asahigitsune" } });
    expect(await source.draw()).toEqual(first);
    expect(await previewGachaSource("furniture").draw()).toMatchObject({ status: "success", result: { name: "風呂いす" } });
  });
  it("ログイン後のガチャ入口から見本画面を表示する", () => {
    const app = readFileSync(new URL("../../mobile/App.tsx", import.meta.url), "utf8");
    expect(app).toContain('onPress={() => setTab("gacha")}');
    expect(app).toMatch(/else if \(!session\) \{\s*body = <LoginScreen[^>]+\/>;\s*\} else \{/);
    expect(app).toMatch(/tab === "gacha" \? \(\s*<GachaScreen/);
  });
  it("残高不足と通信失敗を区別する", async () => {
    expect(previewGachaSource("insufficient").initialBalance).toBeLessThan(previewGachaCost);
    expect(await previewGachaSource("insufficient").draw()).toEqual({ status: "insufficient", balance: 0 });
    expect(await previewGachaSource("network").draw()).toEqual({ status: "network" });
  });
});

describe("ガチャ画面と見本素材", () => {
  const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url));
  const screen = read("mobile/src/screens/GachaScreen.tsx").toString("utf8");
  it("試作・未確定値を明示し、多重操作・直接の抽選や書き込みを防ぐ", () => {
    expect(screen).toContain("試作画面");
    expect(screen).toContain("（仮）");
    expect(screen).toContain("排出率・重複時の扱いは未確定");
    expect(screen).toContain("if (inFlight.current) return;");
    expect(screen).toContain("await activeSource.draw()");
    expect(screen).toContain("activeSource.initialBalance");
    expect(screen).toContain("accessibilityLabel");
    expect(screen).not.toMatch(/Math\.random|\.insert\(|\.update\(|\.rpc\(|購入する|有料ガチャ/);
  });
  it("使用画像は承認済みの台帳素材の縮小見本で、由来とハッシュを追跡する", () => {
    const entries = JSON.parse(read("mobile/assets/preview/gacha-manifest.json").toString("utf8")) as { source: string; ledger: string; ledgerKey: string; sourceSha256: string; asset: string; sha256: string }[];
    const usedAssets = [...screen.matchAll(/require\("..\/..\/(assets\/preview\/[^"]+\.png)"\)/g)].map(match => "mobile/" + match[1]);
    expect(entries.map(entry => entry.asset).sort()).toEqual(usedAssets.sort());
    for (const entry of entries) {
      const ledger = JSON.parse(read(entry.ledger).toString("utf8"));
      expect(ledger[entry.ledgerKey]).toContainEqual(expect.objectContaining({ file: entry.source, sha256: entry.sourceSha256 }));
      expect(createHash("sha256").update(read(entry.source)).digest("hex")).toBe(entry.sourceSha256);
      expect(createHash("sha256").update(read(entry.asset)).digest("hex")).toBe(entry.sha256);
      expect(read(entry.asset).length).toBeLessThanOrEqual(120 * 1024);
    }
  });
});
