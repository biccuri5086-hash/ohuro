import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GACHA_DECORATIONS } from "../../src/lib/game/gacha";

// ガチャのテーマ家具の絵（Issue #405）の検査。mobile/ の TypeScript は読み込まず、文字列として確かめる。

const root = process.cwd();
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

type Entry = { id: string; asset: string; sha256: string; source: string; sourceNumber: number; sourceSha256: string; note?: string };
const manifest = JSON.parse(read("mobile/assets/decor/manifest.json")) as Entry[];

// 元の絵がまだ届いていない品。絵を足すときは、ここから消して台帳に足す（48 点がそろえば空にする）
const NOT_YET = ["yubune", "futon", "senmendai", "zaisu", "chabudai", "tansu", "noren", "andon"].map((p) => `decor_kingyo_${p}`);

describe("テーマ家具の絵", () => {
  it("家具 48 点のそれぞれが、台帳か未着の一覧のどちらか一方にある", () => {
    const furniture = GACHA_DECORATIONS.map((d) => d.id).filter((id) => !id.endsWith("_haikei"));
    expect(furniture).toHaveLength(48);
    expect([...manifest.map((m) => m.id), ...NOT_YET].sort()).toEqual(furniture.sort());
  });

  it("台帳とファイルが一致し、元の絵は重ならず、1 枚 150KB 以下", () => {
    expect(readdirSync(join(root, "mobile/assets/decor")).sort()).toEqual([...manifest.map((m) => `${m.id}.png`), "manifest.json"].sort());
    expect(new Set(manifest.map((m) => m.sourceNumber)).size).toBe(manifest.length);
    expect(new Set(manifest.map((m) => m.sourceSha256)).size).toBe(manifest.length);
    for (const entry of manifest) {
      expect(entry.asset).toBe(`mobile/assets/decor/${entry.id}.png`);
      expect(entry.sourceSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(entry.source).toContain("商用利用の確認");
      const bytes = readFileSync(join(root, entry.asset));
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(entry.sha256);
      expect(statSync(join(root, entry.asset)).size).toBeLessThanOrEqual(150 * 1024);
    }
    expect(manifest.find((m) => m.id === "decor_yukimi_senmendai")?.note).toContain("仮（作り直し待ち）");
  });

  it("アプリの対応表は台帳のとおりで、部屋とガチャの画面が使う", () => {
    const art = read("mobile/src/shared/decorArt.ts");
    expect([...art.matchAll(/require\(/g)]).toHaveLength(manifest.length);
    for (const entry of manifest) expect(art).toContain(`${entry.id}: require("../../assets/decor/${entry.id}.png"),`);
    const room = read("mobile/src/screens/RoomScreen.tsx");
    expect(room).toContain("furnitureArt[id] ?? decorArt[id]");
    expect(room).toContain("itemArt(choice.id)");
    // 絵がない品は、今までどおりの玉
    expect(read("mobile/src/screens/GachaScreen.tsx")).toContain("petArt[itemId] ?? decorArt[itemId] ?? gachaBallArt[stars]!");
  });
});
