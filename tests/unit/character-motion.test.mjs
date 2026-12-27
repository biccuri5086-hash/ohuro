import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

// キャラクターの動きの試作（src/components/lab/characterMotion.module.css）が、
// docs/art/ANIMATION_SPEC.md の規則（案・仮）の範囲にあることを確かめる。
const css = readFileSync(new URL("../../src/components/lab/characterMotion.module.css", import.meta.url), "utf8");
const body = css.replace(/\/\*[\s\S]*?\*\//g, "");

describe("キャラクターの動き（試作）", () => {
  it("animation はすべて prefers-reduced-motion: no-preference の中だけにある", () => {
    const start = body.indexOf("@media (prefers-reduced-motion: no-preference)");
    expect(start).toBeGreaterThanOrEqual(0);
    // 最初の @keyframes の前までがメディアクエリの範囲
    const end = body.indexOf("@keyframes");
    const outside = body.slice(0, start) + body.slice(end);
    // @keyframes の中身は animation 宣言ではないので、animation: の行だけを見る
    const outsideDecls = outside.split("\n").filter((l) => /^\s*animation\s*:/.test(l));
    expect(outsideDecls).toEqual([]);
  });

  it("繰り返す動き（infinite）は呼吸の 1 つだけで、周期は 2 秒以上", () => {
    const lines = body.split("\n").filter((l) => /animation\s*:/.test(l) && /infinite/.test(l));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/breathe/);
    const sec = Number(/([\d.]+)s/.exec(lines[0])?.[1]);
    expect(sec).toBeGreaterThanOrEqual(2);
  });

  it("跳ねは単発（1 回）で、0.2〜1.2 秒", () => {
    const line = body.split("\n").find((l) => /animation\s*:/.test(l) && /\bhop\b/.test(l));
    expect(line).toBeDefined();
    expect(line).not.toMatch(/infinite/);
    const sec = Number(/([\d.]+)s/.exec(line)?.[1]);
    expect(sec).toBeGreaterThanOrEqual(0.2);
    expect(sec).toBeLessThanOrEqual(1.2);
  });

  it("scale の倍率はつぶれ・のびの範囲（±10%）に収まる", () => {
    const scales = [...body.matchAll(/scale\(([\d.]+),\s*([\d.]+)\)/g)].flatMap((m) => [Number(m[1]), Number(m[2])]);
    expect(scales.length).toBeGreaterThan(0);
    for (const v of scales) {
      expect(v).toBeGreaterThanOrEqual(0.9);
      expect(v).toBeLessThanOrEqual(1.1);
    }
  });

  it("呼吸の高さの変化は 3% 以内", () => {
    const frame = /@keyframes breathe\s*\{[\s\S]*?50%\s*\{[\s\S]*?scale\(([\d.]+),\s*([\d.]+)\)/.exec(body);
    expect(frame).not.toBeNull();
    expect(Number(frame[2]) - 1).toBeLessThanOrEqual(0.03);
  });
});
