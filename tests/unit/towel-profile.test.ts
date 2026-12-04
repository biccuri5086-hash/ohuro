import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EMBEDDER_ID, LAB_ASSETS } from "@/lib/photo-check/config";
import {
  addToProfile,
  clearProfile,
  cosineSimilarity,
  loadProfile,
  matchProfile,
  parseProfile,
  PROFILE_MAX_DIM,
  PROFILE_MAX_ITEMS,
  PROFILE_MIN_SIMILARITY,
  PROFILE_STORAGE_KEY,
  type ProfileStorage,
} from "@/lib/photo-check/towel-profile";

/** localStorage の代わり（中身を見られる） */
function memory(): ProfileStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, String(v)),
    removeItem: (k) => void data.delete(k),
  };
}

const vec = (n: number, f: (i: number) => number) => Array.from({ length: n }, (_, i) => f(i));

describe("自分のタオルの登録（Issue #86・D-026）", () => {
  it("保存するのは決まったキーの、数値の並びだけ（画像・Base64 を含まない）", () => {
    const s = memory();
    addToProfile(s, EMBEDDER_ID, vec(1024, (i) => Math.sin(i) / 30));
    expect([...s.data.keys()]).toEqual([PROFILE_STORAGE_KEY]);
    const raw = s.data.get(PROFILE_STORAGE_KEY)!;
    const parsed = JSON.parse(raw);
    expect(Object.keys(parsed).sort()).toEqual(["items", "model", "v"]);
    expect(parsed.model).toBe(EMBEDDER_ID);
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0].every((x: unknown) => typeof x === "number")).toBe(true);
    // 画像や Base64 の痕跡がない
    expect(raw).not.toMatch(/data:|base64|image\//i);
    expect(raw).not.toMatch(/[A-Za-z0-9+/]{40,}/);
  });

  it("数値は小数 4 桁に丸めて残す", () => {
    const s = memory();
    const p = addToProfile(s, EMBEDDER_ID, [0.123456789, -0.987654321]);
    expect(p.items[0]).toEqual([0.1235, -0.9877]);
  });

  it(`登録は ${PROFILE_MAX_ITEMS} 回まで。超えたら古いものから消す`, () => {
    const s = memory();
    for (let k = 1; k <= PROFILE_MAX_ITEMS + 2; k++) addToProfile(s, EMBEDDER_ID, [k, 0, 0]);
    const p = loadProfile(s, EMBEDDER_ID)!;
    expect(p.items).toHaveLength(PROFILE_MAX_ITEMS);
    expect(p.items.map((it) => it[0])).toEqual([3, 4, 5]);
  });

  it("「登録を消す」で残した特徴がすべて消える", () => {
    const s = memory();
    addToProfile(s, EMBEDDER_ID, [1, 0]);
    addToProfile(s, EMBEDDER_ID, [0, 1]);
    clearProfile(s);
    expect(s.data.size).toBe(0);
    expect(loadProfile(s, EMBEDDER_ID)).toBeNull();
  });

  it(`数値の個数が ${PROFILE_MAX_DIM} を超える特徴や、数でない値は登録しない`, () => {
    const s = memory();
    expect(() => addToProfile(s, EMBEDDER_ID, vec(PROFILE_MAX_DIM + 1, () => 0.1))).toThrow();
    expect(() => addToProfile(s, EMBEDDER_ID, [Number.NaN, 1])).toThrow();
    expect(() => addToProfile(s, EMBEDDER_ID, [])).toThrow();
    expect(s.data.size).toBe(0);
  });

  it("壊れた保存内容・余計な項目・別のモデルの特徴は使わない", () => {
    expect(parseProfile(null)).toBeNull();
    expect(parseProfile("{")).toBeNull();
    expect(parseProfile(JSON.stringify({ v: 1, model: EMBEDDER_ID, items: [[1, 2]], image: "data:image/png;base64,AAAA" }))).toBeNull();
    expect(parseProfile(JSON.stringify({ v: 1, model: EMBEDDER_ID, items: [["a"]] }))).toBeNull();
    expect(parseProfile(JSON.stringify({ v: 1, model: EMBEDDER_ID, items: [[1, 2], [1]] }))).toBeNull();
    expect(parseProfile(JSON.stringify({ v: 1, model: EMBEDDER_ID, items: [[1], [2], [3], [4]] }))).toBeNull();
    const s = memory();
    s.setItem(PROFILE_STORAGE_KEY, JSON.stringify({ v: 1, model: "other-model", items: [[1, 0]] }));
    expect(loadProfile(s, EMBEDDER_ID)).toBeNull();
    // 別のモデルの特徴は引き継がず、新しく登録し直す
    expect(addToProfile(s, EMBEDDER_ID, [0, 1]).items).toEqual([[0, 1]]);
  });

  it("登録した特徴のうち、いちばん近いものとの類似度で判定する", () => {
    const profile = { v: 1 as const, model: EMBEDDER_ID, items: [[1, 0, 0], [0, 1, 0]] };
    expect(cosineSimilarity([1, 0, 0], [2, 0, 0])).toBeCloseTo(1);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0);
    expect(cosineSimilarity([1, 0], [1, 0, 0])).toBe(0);
    expect(cosineSimilarity([0, 0], [1, 0])).toBe(0);
    expect(matchProfile(profile, [0.1, 1, 0])).toMatchObject({ matched: true });
    expect(matchProfile(profile, [0, 0, 1])).toMatchObject({ matched: false, similarity: 0 });
    expect(matchProfile(profile, [1, 1, 0], 0.8).matched).toBe(false);
  });

  it("しきい値は仮の値として設定に分けている", () => {
    expect(PROFILE_MIN_SIMILARITY).toBeGreaterThan(0);
    expect(PROFILE_MIN_SIMILARITY).toBeLessThan(1);
    const src = readFileSync("src/lib/photo-check/towel-profile.ts", "utf8");
    // 定義の直前の説明に【仮】と書いてある（登録回数・個数も同じ）
    for (const name of ["PROFILE_MIN_SIMILARITY", "PROFILE_MAX_ITEMS", "PROFILE_MAX_DIM"])
      expect(src).toMatch(new RegExp(`【仮】[^\\n]*\\n(export )?const ${name} `));
  });

  it("特徴を出すモデルは台帳のハッシュと一致し、利用条件を記録している", () => {
    const ledger = JSON.parse(readFileSync("lab/assets.json", "utf8"));
    const m = ledger.assets.find((a: { id: string }) => a.id === "mobilenet-v3-small-embedder");
    expect(createHash("sha256").update(readFileSync(m.file)).digest("hex")).toBe(m.sha256);
    expect(`/${m.file.replace(/^public\//, "")}`).toBe(LAB_ASSETS.embedder);
    expect(m.license).toBe("Apache-2.0");
    expect(m.source).toMatch(/^https:\/\//);
  });

  it("試作の画面は特徴を外に送らず、画像を保存しない", () => {
    const component = readFileSync("src/components/lab/PhotoCheck.tsx", "utf8");
    expect(component).not.toMatch(/fetch\(|sendBeacon|XMLHttpRequest|indexedDB|toDataURL|toBlob/);
    // localStorage には towel-profile の関数を通してだけ書く
    expect(component).not.toMatch(/setItem\(/);
    expect(component).toContain("画像は残しません");
    expect(component).toContain("登録を消す");
  });
});
