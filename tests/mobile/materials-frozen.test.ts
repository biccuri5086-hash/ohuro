import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// アプリで素材を見せない（Issue #328・凍結 D-323-3 の 7）の検査。
// mobile/ の TypeScript は読み込まず、文字列として確かめる（tests/mobile/shared.test.ts と同じ理由）。
// 素材の DB の規則は tests/db/material-shop.test.ts、素材のお店の画面の中身は tests/mobile/shop.test.ts のまま確かめる。

const root = process.cwd();
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const features = read("mobile/src/shared/features.ts");
const shop = read("mobile/src/screens/ShopScreen.tsx");
const pets = read("mobile/src/screens/PetsScreen.tsx");
const screensDir = join(root, "mobile/src/screens");
const screens = readdirSync(screensDir)
  .filter((name) => name.endsWith(".tsx"))
  .map((name) => ({ name, text: readFileSync(join(screensDir, name), "utf8") }));

const GUIDE = "素材は「お店」の「素材」で買えます。";

describe("設定値（凍結 D-323-3）", () => {
  it("SHOW_MATERIALS は false で、凍結 D-323-3 と書いてある", () => {
    const value = features.match(/export const SHOW_MATERIALS: boolean = (true|false);/);
    expect(value?.[1]).toBe("false");
    expect(features).toContain("凍結 D-323-3");
  });

  it("素材のお店の画面（MaterialShop.tsx）は消さずに残す", () => {
    expect(existsSync(join(root, "mobile/src/screens/MaterialShop.tsx"))).toBe(true);
    expect(existsSync(join(root, "tests/db/material-shop.test.ts"))).toBe(true);
  });
});

describe("お店（受け入れ条件 1）", () => {
  it("設定値を読み、「家具」「素材」の切り替えは SHOW_MATERIALS のときだけ出す", () => {
    expect(shop).toContain('import { SHOW_MATERIALS } from "../shared/features";');
    const gate = shop.indexOf("{SHOW_MATERIALS && (");
    expect(gate).toBeGreaterThan(-1);
    const tabs = shop.slice(gate, shop.indexOf("</View>", gate));
    expect(tabs).toContain('<ViewTab label="素材"');
    expect(tabs).toContain('setView("materials")');
    // 素材へ切り替える場所は、この 1 か所だけ
    expect(shop.match(/setView\("materials"\)/g)).toHaveLength(1);
  });

  it("素材の売り場は SHOW_MATERIALS のときだけ出し、ほかの画面からは開かない", () => {
    expect(shop).toContain('{SHOW_MATERIALS && view === "materials" ? (');
    expect(shop.match(/<MaterialShop /g)).toHaveLength(1);
    for (const { name, text } of screens) {
      if (name !== "ShopScreen.tsx") expect(text, name).not.toMatch(/<MaterialShop[\s/>]/);
    }
  });
});

describe("お湯わらし（受け入れ条件 2）", () => {
  it("素材の所持は SHOW_MATERIALS のときだけ出す", () => {
    expect(pets).toContain('import { SHOW_MATERIALS } from "../shared/features";');
    expect(pets).toContain("{SHOW_MATERIALS && <Text style={styles.text}>{ownedMaterialsText(state.materials)}</Text>}");
    expect(pets.match(/ownedMaterialsText\(/g)).toHaveLength(1);
    for (const { name, text } of screens) {
      if (name !== "PetsScreen.tsx") expect(text, name).not.toContain("ownedMaterialsText(");
    }
  });

  it("「素材は『お店』の『素材』で買えます」は SHOW_MATERIALS のときだけ出す", () => {
    const branch = pets.match(/\{SHOW_MATERIALS\s*\?\s*"([^"]*)"\s*:\s*"([^"]*)"\}/);
    expect(branch).not.toBeNull();
    expect(branch?.[1]).toContain(GUIDE);
    expect(branch?.[2]).not.toContain(GUIDE);
    expect(branch?.[2]).toBe("節目のコインと素材の数は仮のものです。");
    // 案内の文は、この分岐の中の 1 か所だけ
    expect(pets.split(GUIDE)).toHaveLength(2);
    for (const { name, text } of screens) {
      if (name !== "PetsScreen.tsx") expect(text, name).not.toContain(GUIDE);
    }
  });
});
