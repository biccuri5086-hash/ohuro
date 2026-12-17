import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  addMisjudge,
  CLASSIFIER_VERSION,
  clearMisjudgeLog,
  countMisjudges,
  loadMisjudgeLog,
  MISJUDGE_MAX_ENTRIES,
  MISJUDGE_STORAGE_KEY,
} from "@/lib/photo-check/misjudge-log";
import { summarizeCategories } from "@/lib/photo-check/config";
import type { ProfileStorage } from "@/lib/photo-check/towel-profile";

function memory(): ProfileStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, String(v)),
    removeItem: (k) => void data.delete(k),
  };
}

const at = new Date("2026-12-04T12:00:00Z");

describe("判定の間違いの報告（Issue #87・D-026）", () => {
  it("残すのは種類・判定結果・bath towel の確からしさ・モデル版・時刻だけ", () => {
    const s = memory();
    addMisjudge(s, { kind: "missed", verdict: "not-sure", bathTowelScore: 0.123456 }, at);
    expect([...s.data.keys()]).toEqual([MISJUDGE_STORAGE_KEY]);
    const raw = s.data.get(MISJUDGE_STORAGE_KEY)!;
    expect(JSON.parse(raw)).toEqual([
      { kind: "missed", verdict: "not-sure", bathTowelScore: 0.123, model: CLASSIFIER_VERSION, at: "2026-12-04T12:00:00.000Z" },
    ]);
    expect(raw).not.toMatch(/data:|base64|image\//i);
  });

  it(`記録は ${MISJUDGE_MAX_ENTRIES} 件まで。超えたら古いものから消す`, () => {
    const s = memory();
    for (let i = 0; i < MISJUDGE_MAX_ENTRIES + 5; i++)
      addMisjudge(s, { kind: i % 2 ? "missed" : "false-pass", verdict: "towel", bathTowelScore: 0.5 }, new Date(at.getTime() + i * 1000));
    const log = loadMisjudgeLog(s);
    expect(log).toHaveLength(MISJUDGE_MAX_ENTRIES);
    expect(log[0]!.at).toBe(new Date(at.getTime() + 5000).toISOString());
  });

  it("「記録を消す」ですべて消える", () => {
    const s = memory();
    addMisjudge(s, { kind: "false-pass", verdict: "towel", bathTowelScore: 0.9 }, at);
    clearMisjudgeLog(s);
    expect(s.data.size).toBe(0);
    expect(loadMisjudgeLog(s)).toEqual([]);
  });

  it("確からしさは 0〜1 に収め、壊れた記録や余計な項目（画像など）を含む記録は読まない", () => {
    const s = memory();
    expect(addMisjudge(s, { kind: "missed", verdict: "not-sure", bathTowelScore: 1.7 }, at)[0]!.bathTowelScore).toBe(1);
    s.setItem(MISJUDGE_STORAGE_KEY, "{");
    expect(loadMisjudgeLog(s)).toEqual([]);
    s.setItem(
      MISJUDGE_STORAGE_KEY,
      JSON.stringify([
        { kind: "missed", verdict: "not-sure", bathTowelScore: 0.1, model: "m", at: at.toISOString(), image: "data:image/png;base64,AAAA" },
        { kind: "other", verdict: "not-sure", bathTowelScore: 0.1, model: "m", at: at.toISOString() },
        { kind: "missed", verdict: "not-sure", bathTowelScore: 0.1, model: "m", at: at.toISOString() },
      ]),
    );
    expect(loadMisjudgeLog(s)).toHaveLength(1);
  });

  it("bath towel が判定に使う上位の候補に入らなくても、実際の確からしさを記録用に取り出す（監査指摘）", () => {
    const all = [
      ...Array.from({ length: 25 }, (_, i) => ({ categoryName: `label${i}`, score: 0.5 - i * 0.01 })),
      { categoryName: "bath towel", score: 0.012 },
    ];
    const { categories, bathTowelScore } = summarizeCategories(all, 20);
    expect(categories).toHaveLength(20);
    expect(categories.some((c) => c.categoryName === "bath towel")).toBe(false);
    expect(bathTowelScore).toBe(0.012);
    // 判定に使う候補は、確からしさの高い順の上位（今までと同じ）
    expect(categories[0]!.categoryName).toBe("label0");
    expect(summarizeCategories([{ categoryName: "quilt", score: 0.9 }]).bathTowelScore).toBe(0);
  });

  it("保存に失敗したら（容量の上限など）例外を投げ、記録は変わらない（監査指摘）", () => {
    const s = memory();
    addMisjudge(s, { kind: "missed", verdict: "not-sure", bathTowelScore: 0.1 }, at);
    const before = s.data.get(MISJUDGE_STORAGE_KEY);
    const full: ProfileStorage = {
      ...s,
      setItem: () => {
        throw new DOMException("full", "QuotaExceededError");
      },
    };
    expect(() => addMisjudge(full, { kind: "false-pass", verdict: "towel", bathTowelScore: 0.9 }, at)).toThrow();
    expect(s.data.get(MISJUDGE_STORAGE_KEY)).toBe(before);
  });

  it("画面は保存の失敗を捕まえて知らせ、未報告のまま残す（監査指摘）", () => {
    const component = readFileSync("src/components/lab/PhotoCheck.tsx", "utf8");
    expect(component).toMatch(/try \{\s*setMisjudgeLog\(addMisjudge\(/);
    expect(component).toContain("記録を残せませんでした");
  });

  it("種類ごとの件数を数える", () => {
    const s = memory();
    addMisjudge(s, { kind: "missed", verdict: "not-sure", bathTowelScore: 0 }, at);
    addMisjudge(s, { kind: "missed", verdict: "not-sure", bathTowelScore: 0 }, at);
    const log = addMisjudge(s, { kind: "false-pass", verdict: "towel", bathTowelScore: 0.8 }, at);
    expect(countMisjudges(log)).toEqual({ missed: 2, "false-pass": 1 });
  });

  it("件数の上限は仮の値として設定に分けている", () => {
    const src = readFileSync("src/lib/photo-check/misjudge-log.ts", "utf8");
    expect(src).toMatch(/【仮】[^\n]*\nexport const MISJUDGE_MAX_ENTRIES /);
  });

  it("画面は記録を外に送らず、localStorage を直接触らない。責める・焦らせる文言を使わない", () => {
    const component = readFileSync("src/components/lab/PhotoCheck.tsx", "utf8");
    expect(component).not.toMatch(/fetch\(|sendBeacon|XMLHttpRequest|localStorage|setItem\(/);
    expect(component).toContain("タオルなのに通らなかった");
    expect(component).toContain("タオルではないのに通った");
    expect(component).toContain("記録を消す");
    expect(component).not.toMatch(/あなたのせい|サボ|急いで|今すぐ/);
  });
});
