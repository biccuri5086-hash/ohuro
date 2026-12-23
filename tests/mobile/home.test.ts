import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { availableSlot, coordinateFromTouch, previewHomeSource } from "../../src/lib/game/home-preview";
import { HOME_COORDINATE_MAX, HOME_FURNITURE_MAX } from "../../src/lib/game/home-layout";

describe("マイホームの操作見本", () => {
  it("家具を置く、動かす、しまう操作が応答に反映される", async () => {
    const source = previewHomeSource();
    const initial = await source.read();
    const item = initial.owned[0]!;
    const placed = await source.place(item, 50, 100, initial);
    const moved = await source.place(item, 100, 200, placed);
    expect(moved.placed).toEqual([{ id: item.id, slot: placed.placed[0]!.slot, x: 100, y: 200 }]);
    expect((await source.remove(moved.placed[0]!)).placed).toEqual([]);
    expect((await previewHomeSource().read()).placed).toEqual([]);
  });
  it("所持していない仮の家具を配置できない", async () => {
    const source = previewHomeSource();
    await expect(source.place({ id: "unknown", itemId: "unknown", name: "" }, 50, 100, await source.read())).rejects.toThrow();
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

describe("マイホームの画面と見本素材", () => {
  const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url));
  it("ログイン後にマイホームへ移動し、見本・上限・読み込み状態を明示する", () => {
    const app = read("mobile/App.tsx").toString("utf8");
    const screen = read("mobile/src/screens/MyHomeScreen.tsx").toString("utf8");
    expect(app).toMatch(/else if \(!session\) \{\s*body = <LoginScreen[^>]+\/>;\s*\} else \{/);
    expect(app).toContain('onPress={() => setTab("home")}');
    expect(app).toMatch(/tab === "home" \? \(\s*<MyHomeScreen/);
    expect(screen).toContain("試作画面");
    expect(screen).toContain("（仮）");
    expect(screen).toContain("操作見本（所持・配置とも仮。保存されません）");
    expect(screen).toContain('resizeMode="cover"');
    expect(screen).toContain("accessibilityLabel");
    expect(screen).toContain("cause instanceof HomeCapacityError");
    expect(screen).toContain("disabled={busy || (!data && !error)}");
    expect(availableSlot(Array.from({ length: HOME_FURNITURE_MAX }, (_, index) => ({ slot: index + 1, id: String(index), x: 0, y: 0 })))).toBeNull();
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
