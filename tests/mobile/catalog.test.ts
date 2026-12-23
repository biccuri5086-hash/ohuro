import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { catalog, ownershipOf, previewCatalogData } from "../../mobile/src/shared/catalogPreview";

describe("試作図鑑", () => {
  it("素材台帳の掲載キャラクターと名前が一致する", () => {
    const ledger = JSON.parse(readFileSync(new URL("../../art/characters.json", import.meta.url), "utf8"));
    expect(catalog.map(({ id, name }) => ({ id, name }))).toEqual(
      ledger.characters.map(({ id, nameJa }: { id: string; nameJa: string }) => ({ id, name: nameJa })),
    );
  });
  it("所持済み、未所持、対応未設定を区別する", () => {
    expect(ownershipOf(catalog[0], previewCatalogData)).toBe("owned");
    expect(ownershipOf(catalog[1], previewCatalogData)).toBe("unowned");
    expect(ownershipOf(catalog[4], previewCatalogData)).toBe("unknown");
    expect(ownershipOf(catalog[0], { source: "server", ownedIds: [] })).toBe("unowned");
  });
  it("本人の所持品だけを読み取る", () => {
    const source = readFileSync(new URL("../../mobile/src/shared/catalogOwnership.ts", import.meta.url), "utf8");
    expect(source).toContain('.from("user_items")');
    expect(source).toContain('.eq("user_id", userId)');
    expect(source).not.toMatch(/\.insert\(|\.update\(|\.delete\(/);
  });
});
