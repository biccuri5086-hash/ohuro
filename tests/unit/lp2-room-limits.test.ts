import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isFull, maxOf } from "@/components/lp2/room-limits";

describe("湯宿を試す: 同じ物を置ける数の上限", () => {
  it("丸窓・行灯・花飾り・脱衣かごは2個、ほかの家具とお湯わらしは1個まで", () => {
    for (const k of ["marumado", "andon", "hanakazari", "kago"]) expect(maxOf(k), k).toBe(2);
    for (const k of ["bookshelf", "chabudai", "rattan-chair", "tansu"]) expect(maxOf(k), k).toBe(1);
    for (const k of ["yuno", "awamoko", "mizuhane", "asahigitsune", "yuzunyan", "yuzukapi"]) expect(maxOf(k), k).toBe(1);
  });

  it("上限に届いたら置けず、しまうとまた置ける", () => {
    expect(isFull([], "yuno")).toBe(false);
    expect(isFull([{ kind: "yuno" }], "yuno")).toBe(true);
    expect(isFull([{ kind: "andon" }, { kind: "yuno" }], "andon")).toBe(false);
    expect(isFull([{ kind: "andon" }, { kind: "andon" }], "andon")).toBe(true);
  });

  it("画面の名前と種類が合っている（窓＝丸窓、花飾り、行灯、脱衣かご）", () => {
    const furniture = readFileSync("src/components/lp/Furniture.tsx", "utf8");
    for (const n of ["丸窓", "花飾り", "行灯", "脱衣かご"]) expect(furniture, n).toContain(n);
  });
});
