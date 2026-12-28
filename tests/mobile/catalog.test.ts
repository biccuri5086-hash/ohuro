import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { catalog, ownershipOf } from "../../src/lib/game/catalog-preview";
import { GACHA_PETS, STARTER_PET, PLACEHOLDER_PET_IDS } from "../../src/lib/game/pets";

describe("お湯わらし図鑑", () => {
  it("素材台帳の掲載キャラクターと名前が一致する", () => {
    const ledger = JSON.parse(readFileSync(new URL("../../art/characters.json", import.meta.url), "utf8"));
    const characters = ledger.characters.filter((entry: { id: string }) => entry.id !== "asahigitsune");
    expect(catalog.map(({ id, name }) => ({ id: id.slice(4), name }))).toEqual(expect.arrayContaining([
      ...characters.map(({ id, nameJa }: { id: string; nameJa: string }) => ({ id, name: nameJa })),
      { id: "yunosuke", name: "ゆのすけ" },
      { id: "awamoko", name: "あわもこ" },
    ]));
    expect(catalog).toHaveLength(13);
    expect(catalog[0]).toEqual({ ...STARTER_PET, stars: null });
    expect(catalog.slice(1)).toEqual(expect.arrayContaining([...GACHA_PETS]));
    expect(catalog.map(entry => entry.id)).not.toContain("pet_asahigitsune");
    for (const id of PLACEHOLDER_PET_IDS) expect(catalog.map(entry => entry.id)).not.toContain(id);
  });
  it("本人の所持品に含まれる ID だけを所持済みにする", () => {
    const data = { ownedIds: ["pet_yunosuke", "pet_01", "pet_02", "pet_03", "pet_04"] };
    for (const entry of catalog) {
      expect(ownershipOf(entry, data)).toBe(entry.id === STARTER_PET.id ? "owned" : "unowned");
      expect(ownershipOf(entry, { ownedIds: [] })).toBe("unowned");
    }
    expect(catalog.filter(entry => ownershipOf(entry, data) === "owned")).toEqual([catalog[0]]);
  });
  it("本人の所持品だけを読み取る", () => {
    const source = readFileSync(new URL("../../mobile/src/shared/catalogOwnership.ts", import.meta.url), "utf8");
    expect(source).toContain('.from("user_items")');
    expect(source).toContain('.eq("user_id", userId)');
    expect(source).not.toMatch(/\.insert\(|\.update\(|\.delete\(/);
  });
});

describe("お湯わらし図鑑の導線と素材", () => {
  const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url));
  it("ログイン後に図鑑タブから一覧へ移動する", () => {
    const app = read("mobile/App.tsx").toString("utf8");
    const screen = read("mobile/src/screens/CatalogScreen.tsx").toString("utf8");
    expect(app).toMatch(/else if \(!session\) \{\s*body = <LoginScreen[^>]+\/>;\s*\} else \{/);
    expect(app).toContain('onPress={() => setTab("catalog")}');
    expect(app).toMatch(/tab === "catalog" \? \(\s*<CatalogScreen/);
    expect(screen).toContain("<FlatList");
    expect(app).toContain('useState<Tab>("bath")');
    for (const [tab, label] of Object.entries({ bath: "おふろ", pets: "お湯わらし", catalog: "図鑑", shop: "お店", profile: "プロフィール" })) {
      expect(app).toContain(`label="${label}" selected={tab === "${tab}"} onPress={() => setTab("${tab}")}`);
    }
    expect(screen).toContain("読み込めませんでした");
    expect(screen).toContain('label="再読み込み"');
    expect(screen).toContain("setData(null)");
    expect(screen).toContain("data={data ? catalog : []}");
    expect(screen).toContain("item.stars !== null");
    expect(screen).toContain("仮");
    expect(screen).toContain('status !== "owned" && styles.silhouette');
    expect(screen).not.toContain("previewCatalogData");
    expect(screen).toContain("accessibilityLabel");
  });
  it("台帳の掲載素材に由来し、除外対象が混じらず、各画像のハッシュと上限が一致する", () => {
    const ledger = JSON.parse(read("art/characters.json").toString("utf8"));
    const manifest = JSON.parse(read("mobile/assets/preview/characters/manifest.json").toString("utf8")) as { id: string; source: string; sourceSha256: string; asset: string; sha256: string }[];
    const files = readdirSync(new URL("../../mobile/assets/preview/characters/", import.meta.url)).filter(name => name.endsWith(".png")).sort();
    expect(files).toEqual(manifest.map(entry => entry.id + ".png").sort());
    expect(manifest.map(entry => `pet_${entry.id}`).sort()).toEqual(catalog.map(entry => entry.id).sort());
    for (const entry of manifest) {
      if (entry.id === "yunosuke" || entry.id === "awamoko") {
        expect(entry.source).toBe(entry.id === "yunosuke" ? "src/assets/lp2/char-yuno.webp" : "src/assets/lp2/char-awamoko.webp");
      } else {
        expect(ledger.characters).toContainEqual(expect.objectContaining({ id: entry.id, file: entry.source, sha256: entry.sourceSha256 }));
      }
      expect(createHash("sha256").update(read(entry.source)).digest("hex")).toBe(entry.sourceSha256);
      expect(createHash("sha256").update(read(entry.asset)).digest("hex")).toBe(entry.sha256);
      expect(read(entry.asset).length).toBeLessThanOrEqual(120 * 1024);
    }
  });
});
