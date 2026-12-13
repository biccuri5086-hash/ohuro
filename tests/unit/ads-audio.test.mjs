import { describe, expect, it } from "vitest";
import { AUDIO, VIDEO } from "../../scripts/ads/ads.config.mjs";
import { SCENE_COUNT, synthesizeMusic, toWav } from "../../scripts/ads/synth-audio.mjs";
import { sceneTiming } from "../../scripts/ads/timing.mjs";

describe("広告動画の場面の長さ（Issue #91）", () => {
  const minStep = VIDEO.sceneSeconds - VIDEO.fadeSeconds;

  it("声が短い場面は、元の動画と同じ間隔（1.9 秒）を保つ", () => {
    const t = sceneTiming([0.5, 0.5, 0.5, 0.5, 0.5]);
    expect(minStep).toBeCloseTo(1.9);
    expect(t.starts).toEqual([0, 1.9, 3.8, 5.7, 7.6]);
    expect(t.total).toBeCloseTo(t.starts[4] + VIDEO.sceneSeconds, 3);
  });

  it("声が長い場面は、声が終わってから次の場面に移る", () => {
    const voices = [2.1, 1.8, 3.0, 1.0, 3.2];
    const t = sceneTiming(voices);
    for (let i = 0; i < voices.length - 1; i++) {
      const voiceEnd = t.voiceStarts[i] + voices[i];
      expect(t.starts[i + 1] - t.starts[i]).toBeGreaterThanOrEqual(minStep - 1e-9);
      // 次の場面の切り替え（クロスフェード）が始まる前に、声が終わっている
      expect(voiceEnd).toBeLessThanOrEqual(t.starts[i + 1] + 1e-9);
    }
    // 最後の声の後に余韻がある
    expect(t.total).toBeCloseTo(t.voiceStarts[4] + voices[4] + AUDIO.tailSeconds, 3);
  });

  it("声は各場面の開始から少し遅れて始まる", () => {
    const t = sceneTiming([1, 1, 1, 1, 1]);
    t.voiceStarts.forEach((v, i) => expect(v).toBeCloseTo(t.starts[i] + AUDIO.leadSeconds, 3));
  });

  it("静止画の表示時間の合計から重なりを引くと、全体の長さになる", () => {
    const t = sceneTiming([2.07, 1.83, 1.81, 1.82, 3.18]);
    const sum = t.frameSeconds.reduce((a, b) => a + b, 0) - VIDEO.fadeSeconds * (t.frameSeconds.length - 1);
    expect(sum).toBeCloseTo(t.total, 2);
  });

  it("声の長さが不正なら止まる", () => {
    expect(() => sceneTiming([])).toThrow();
    expect(() => sceneTiming([1, 0, 1])).toThrow();
    expect(() => sceneTiming([1, Number.NaN])).toThrow();
  });
});

describe("広告動画の BGM・効果音の合成（Issue #91）", () => {
  const SR = 8000; // テストは軽くするため低いサンプリング周波数で確かめる
  const starts = [0, 2.5, 5, 7.5, 10];

  for (const mood of ["bright", "night-to-bright"]) {
    it(`${mood}: 指定した長さで、音割れしない（ピーク -3 dBFS）`, () => {
      const { left, right } = synthesizeMusic(mood, starts, 13, SR);
      expect(left.length).toBe(13 * SR);
      expect(right.length).toBe(13 * SR);
      let peak = 0;
      for (let i = 0; i < left.length; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
      expect(peak).toBeGreaterThan(0.5);
      expect(peak).toBeLessThanOrEqual(0.7081);
      // 最後はフェードアウトして無音で終わる
      expect(Math.abs(left[left.length - 1])).toBeLessThan(0.01);
    });
  }

  // 事前登録特典入りの v2（Issue #150）。場面の数は雰囲気ごとに決まっている
  for (const [mood, n] of [["bright-bonus", 5], ["night-to-bright-bonus", 6]]) {
    it(`${mood}: ${n} 場面で、音割れせず、最後は無音で終わる`, () => {
      expect(SCENE_COUNT[mood]).toBe(n);
      const { left, right } = synthesizeMusic(mood, Array.from({ length: n }, (_, i) => i * 2.5), 17, SR);
      let peak = 0;
      for (let i = 0; i < left.length; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
      expect(peak).toBeGreaterThan(0.5);
      expect(peak).toBeLessThanOrEqual(0.7081);
      expect(Math.abs(left[left.length - 1])).toBeLessThan(0.01);
    });
  }

  it("同じ引数なら毎回同じ音になる", () => {
    const a = toWav(synthesizeMusic("bright", starts, 13, SR), SR);
    const b = toWav(synthesizeMusic("bright", starts, 13, SR), SR);
    expect(a.equals(b)).toBe(true);
    expect(a.subarray(0, 4).toString()).toBe("RIFF");
    expect(a.length).toBe(44 + 13 * SR * 4);
  });

  it("未定義の雰囲気や場面の数の誤りは止まる", () => {
    expect(() => synthesizeMusic("dark", starts, 13, SR)).toThrow();
    expect(() => synthesizeMusic("bright", [0, 2], 5, SR)).toThrow();
    expect(() => synthesizeMusic("night-to-bright-bonus", starts, 13, SR)).toThrow(); // 6 場面が前提
  });
});
