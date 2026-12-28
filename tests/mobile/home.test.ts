import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { availableSlot, coordinateFromTouch } from "../../src/lib/game/home-preview";
import { HOME_COORDINATE_MAX } from "../../src/lib/game/home-layout";

import type { HomeSource } from "../../src/lib/game/home-preview";
import { FURNITURE_SIZES } from "../../src/lib/game/furniture";

async function testHome(party: string[] = []): Promise<HomeSource> {
  type Row = { user_item_id: string; slot: number; x: number; y: number };
  let placed: Row[] = [];
  const item_id = "furniture_tansu_ume";
  const client = {
    rpc: async () => ({ data: party }),
    from(table: string) {
      if (table === "furniture_catalog") return { select: async () => ({ data: [{ item_id, size: "large" }, { item_id: "furniture_01", size: "small" }] }) };
      if (table === "items") return { select() { return this; }, eq() { return this; }, single: async () => ({ data: { name: "編成の子" } }) };
      if (table === "user_items") return {
        select() { return this; }, eq() { return this; }, order() { return this; },
        range: async () => ({ data: ["1", "2", "3"].map(id => ({ id, item_id: id === "3" ? "furniture_01" : item_id, items: { name: id === "3" ? "仮の家具" : "梅のたんす" } })) }),
      };
      if (table !== "home_furniture") throw new Error(table);
      function write(apply: (id: string) => void) {
        let id = "";
        return {
          eq(key: string, value: string) { if (key === "user_item_id") id = value; return this; },
          select() { return this; }, async single() { apply(id); return {}; },
        };
      }
      return {
        select: () => ({ eq: async () => ({ data: placed }) }),
        insert: (row: Row) => write(() => { placed.push(row); }),
        update: (position: Pick<Row, "x" | "y">) => write(id => { placed = placed.map(row => row.user_item_id === id ? { ...row, ...position } : row); }),
        delete: () => write(id => { placed = placed.filter(row => row.user_item_id !== id); }),
      };
    },
  };
  // モバイルの依存をインストールしないルートの型検査でも、テストでは実際のアダプターを使う。
  const adapter = "../../mobile/src/shared/homeSource";
  const { serverHomeSource } = await import(adapter);
  return serverHomeSource(client, "owner");
}

describe("マイホームの家具と編成", () => {
  it("同じ品目の二個目だけを置き、動かし、しまえる", async () => {
    const source = await testHome();
    const initial = await source.read();
    expect(initial.pet.id).toBe("pet_yunosuke");
    const item = initial.owned[1]!;
    const placed = await source.place(item, 50, 100, initial);
    expect(placed.placed).toEqual([{ id: "2", slot: 21, x: 50, y: 100 }]);
    const moved = await source.place(item, 100, 200, placed);
    expect(moved.placed).toEqual([{ id: "2", slot: 21, x: 100, y: 200 }]);
    expect((await source.remove(moved.placed[0]!)).placed).toEqual([]);
    const legacy = await source.place(initial.owned[2]!, 0, 0, initial);
    expect(legacy.placed[0]?.slot).toBe(1);
    expect((await (await testHome(["pet_2", "pet_3"])).read()).pet).toEqual({ id: "pet_2", name: "編成の子" });
  });
  it("所持していない家具を配置できない", async () => {
    const source = await testHome();
    await expect(source.place({ id: "unknown", itemId: "unknown", name: "", size: "small" }, 50, 100, await source.read())).rejects.toThrow();
  });
  it.each(["small", "large"] as const)("大小別に最後の空き枠と満杯を判定する (%s)", size => {
    const { firstSlot, lastSlot } = FURNITURE_SIZES[size];
    const occupied = Array.from({ length: 26 }, (_, i) => ({ slot: i + 1, id: String(i), x: 0, y: 0 }));
    expect(availableSlot([], size)).toBe(firstSlot);
    expect(availableSlot(occupied.filter(p => p.slot !== lastSlot), size)).toBe(lastSlot);
    expect(availableSlot(occupied.filter(p => p.slot >= firstSlot && p.slot <= lastSlot), size)).toBeNull();
  });
  it("タップ位置を既存の仮座標範囲に収める", () => {
    expect(coordinateFromTouch(200, 100)).toBe(HOME_COORDINATE_MAX);
    expect(coordinateFromTouch(50, 100)).toBe(HOME_COORDINATE_MAX / 2);
    expect(coordinateFromTouch(-10, 100)).toBe(0);
  });
  it("所持・配置の読み書きは本人のサーバー行を使う", () => {
    const src = readFileSync(new URL("../../mobile/src/shared/homeSource.ts", import.meta.url), "utf8");
    expect(src).toContain('.from("user_items")');
    expect(src).toContain('.eq("user_id", userId)');
    expect(src).toContain('.from("home_furniture").insert(');
    expect(src).toContain('.from("home_furniture").update(');
    expect(src).toContain('.from("home_furniture").delete()');
  });
});

describe("マイホームの画面と部屋素材", () => {
  const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url));
  it("ログイン後にマイホームへ移動し、配置状態・上限・読み込み状態を明示する", () => {
    const app = read("mobile/App.tsx").toString("utf8");
    const screen = read("mobile/src/screens/MyHomeScreen.tsx").toString("utf8");
    expect(app).toMatch(/else if \(!session\) \{\s*body = <LoginScreen[^>]+\/>;\s*\} else \{/);
    expect(app).toContain('onPress={() => setTab("home")}');
    expect(app).toMatch(/tab === "home" \? \(\s*<MyHomeScreen/);
    expect(app).toContain('useState<Tab>("bath")');
    for (const tab of ["bath", "pets", "shop", "profile"]) expect(app).toContain(`setTab("${tab}")`);
    expect(screen).not.toContain("操作見本");
    expect(screen).toContain('petArt[data.pet.id]');
    expect(screen).toContain('furnitureArt[item.itemId]');
    expect(screen).toContain('大きい家具');
    expect(screen).toContain('小さい家具');
    expect(screen).toContain('#${item.id}');
    expect(screen).toContain('・配置中');
    expect(screen).toContain('resizeMode="cover"');
    expect(screen).toContain("accessibilityLabel");
    expect(screen).toContain("cause instanceof HomeCapacityError");
    expect(screen).toContain("disabled={busy || (!data && !error)}");
  });
  it("縮小画像は既存素材台帳に対応し、ハッシュとサイズ上限を追跡する", () => {
    const entries = JSON.parse(read("mobile/assets/preview/home/manifest.json").toString("utf8")) as { source: string; ledger: string; ledgerKey: string; sourceSha256: string; asset: string; sha256: string }[];
    const files = readdirSync(new URL("../../mobile/assets/preview/home/", import.meta.url)).filter(name => name.endsWith(".png")).map(name => "mobile/assets/preview/home/" + name).sort();
    expect(entries.map(entry => entry.asset).sort()).toEqual(files);
    for (const entry of entries) {
      const ledger = JSON.parse(read(entry.ledger).toString("utf8"));
      expect(ledger[entry.ledgerKey]).toContainEqual(expect.objectContaining({ file: entry.source, sha256: entry.sourceSha256 }));
      expect(createHash("sha256").update(read(entry.source)).digest("hex")).toBe(entry.sourceSha256);
      expect(createHash("sha256").update(read(entry.asset)).digest("hex")).toBe(entry.sha256);
      expect(read(entry.asset).length).toBeLessThanOrEqual(120 * 1024);
    }
  });
});
