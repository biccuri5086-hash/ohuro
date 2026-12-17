import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { INITIAL_ITEM_COUNT, ITEM_KINDS, PET_LEVEL_INITIAL, PET_LEVEL_MIN, RARITY_TIER_MAX, RARITY_TIER_MIN, isItemKind } from "@/lib/game/items";

const migration = readFileSync(join(process.cwd(), "supabase", "migrations", "20261217090000_game_items_levels.sql"), "utf8");

describe("アイテムの設定値と DB のマスタの整合（Issue #163）", () => {
  it("種別の判定は、定義した種別だけを通す", () => {
    for (const k of ITEM_KINDS) expect(isItemKind(k)).toBe(true);
    for (const bad of ["weapon", "", null, undefined, 1, "PET"]) expect(isItemKind(bad)).toBe(false);
  });

  it("マイグレーションの種別の check が、設定値の種別と同じ", () => {
    const m = /kind in \(([^)]*)\)/.exec(migration);
    expect(m).not.toBeNull();
    const kinds = [...(m![1] ?? "").matchAll(/'([a-z]+)'/g)].map((x) => x[1]);
    expect(kinds).toEqual([...ITEM_KINDS]);
  });

  it("マイグレーションの初期アイテムの件数が、設定値（12【仮】）と同じ", () => {
    const insert = /insert into public\.items[\s\S]*?;\n/.exec(migration)?.[0] ?? "";
    const ids = [...insert.matchAll(/\('([a-z0-9_]+)',/g)].map((x) => x[1]);
    expect(ids).toHaveLength(INITIAL_ITEM_COUNT);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("レア度の枠とレベルの下限が、マイグレーションの check と同じ", () => {
    expect(migration).toContain(`rarity_tier between ${RARITY_TIER_MIN} and ${RARITY_TIER_MAX}`);
    expect(migration).toContain(`level >= ${PET_LEVEL_MIN}`);
    expect(PET_LEVEL_INITIAL).toBeGreaterThanOrEqual(PET_LEVEL_MIN);
  });

  it("レベルの上限は未確定なので、マイグレーションに上限の check がない", () => {
    expect(migration).not.toMatch(/level\s*(<=|<|between)/);
  });
});
