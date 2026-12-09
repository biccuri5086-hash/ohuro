import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const ledger = JSON.parse(readFileSync("art/props.json", "utf8"));
const files = readdirSync("src/assets/props").filter((f) => f.endsWith(".webp"));
const sha = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
const render = readFileSync("scripts/ads/render-ads.mjs", "utf8");

describe("画像生成 AI の小物の画像の台帳（Issue #97・D-015）", () => {
  it("置き場所の画像はすべて台帳に記録され、ハッシュが一致する", () => {
    expect(files.sort()).toEqual(ledger.props.map((p) => `${p.id}.webp`).sort());
    for (const p of ledger.props) expect(sha(p.file), p.id).toBe(p.sha256);
  });

  it("出所（サービス・生成した人・受け取った日・元の画像のハッシュ）と加工内容を記録している", () => {
    for (const p of ledger.props) {
      expect(p.source.service).toContain("ChatGPT");
      expect(p.source.generatedBy).toBeTruthy();
      expect(p.source.generatedAt).toBeTruthy();
      expect(p.source.receivedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(p.source.originalSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(p.processing).toBeTruthy();
    }
    expect(ledger.termsCheck.status).toBeTruthy();
  });

  it("画像は 1 枚 120KB 以下に収めている", () => {
    for (const f of files) expect(readFileSync(`src/assets/props/${f}`).length).toBeLessThanOrEqual(120 * 1024);
  });

  it("台帳の画像はすべて広告の生成スクリプトから使われている", () => {
    for (const p of ledger.props) expect(render, p.id).toContain(`prop("${p.id}"`);
  });
});
