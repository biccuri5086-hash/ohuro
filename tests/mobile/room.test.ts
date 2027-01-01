import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { bindRoomOrientation } from "@/lib/game/room-orientation";
import { GACHA_DECORATIONS } from "@/lib/game/gacha";

const root = process.cwd();
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const screen = read("mobile/src/screens/RoomScreen.tsx");
const app = read("mobile/App.tsx");

describe("部屋の画面（受け入れ条件 4）", () => {
  it("読むのは一覧と本人の行だけで、変えるのは DB の関数 2 つに枠と品目だけを送る", () => {
    expect(screen).not.toMatch(/\.(insert|update|delete|upsert)\(/);
    expect(screen).not.toContain("p_user_id");
    expect([...screen.matchAll(/rpc\("(\w+)", \{ ([^}]*) \}/g)].map((m) => [m[1], m[2]])).toEqual([
      ["place_room_item", "p_slot: slot.slot, p_item_id: itemId"],
      ["remove_room_item", "p_slot: slot.slot"],
    ]);
    expect(screen.match(/eq\("user_id", userId\)/g)).toHaveLength(2);
  });

  it("部屋を開いている間だけ横にし、戻る手段がある", () => {
    expect(app).toContain("useRoomOrientation(inRoom)");
    expect(app).toContain('const inRoom = !loading && !!session && tab === "room";');
    expect(app).toContain("hardwareBackPress");
    expect(screen).toContain('label="もどる"');
    const config = JSON.parse(read("mobile/app.json")).expo;
    expect(config.orientation).toBe("portrait");
    expect(config.ios.infoPlist.UISupportedInterfaceOrientations).toContain("UIInterfaceOrientationLandscapeRight");
  });
});

describe("向きの固定", () => {
  it("退室した後に、遅れた横固定をしない。アプリに戻ったら固定し直す", async () => {
    const pending = { current: Promise.resolve() };
    let onState: (state: string) => void = () => {};
    const remove = vi.fn();
    const subscribe = (listener: (state: string) => void) => {
      onState = listener;
      return { remove };
    };
    const landscape = vi.fn(async () => {});
    const stop = bindRoomOrientation(pending, landscape, subscribe);
    await pending.current;
    onState("background");
    onState("active");
    await pending.current;
    expect(landscape).toHaveBeenCalledTimes(2);
    onState("active");
    stop();
    await pending.current;
    expect(landscape).toHaveBeenCalledTimes(2);
    expect(remove).toHaveBeenCalled();
  });
});

describe("背景の絵（D-397-1）", () => {
  it("6 枚が台帳と一致し、1 枚 300KB 以下で、ガチャの背景の品目と対応する", () => {
    const manifest = JSON.parse(read("mobile/assets/room/manifest.json")) as { id: string; asset: string; sha256: string; sourceSha256: string }[];
    const art = read("mobile/src/shared/roomArt.ts");
    expect(manifest.map((m) => m.id).sort()).toEqual(GACHA_DECORATIONS.filter((d) => d.id.endsWith("_haikei")).map((d) => d.id).sort());
    expect(art.match(/require\(/g)).toHaveLength(6);
    for (const entry of manifest) {
      expect(createHash("sha256").update(readFileSync(join(root, entry.asset))).digest("hex")).toBe(entry.sha256);
      expect(entry.sourceSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(statSync(join(root, entry.asset)).size).toBeLessThanOrEqual(300 * 1024);
      expect(art).toContain(`${entry.id}: require("../../${entry.asset.replace("mobile/", "")}")`);
    }
  });
});
