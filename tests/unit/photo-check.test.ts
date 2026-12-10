import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isLabEnabled, isLabPath } from "@/lib/lab/enabled";
import { colorHistogram, compareFeatures, differenceHash, hammingDistance, histogramOverlap } from "@/lib/photo-check/compare";
import { CLASSIFY_MAX_RESULTS, COMPARE_THRESHOLDS, judgeTowel, LAB_ASSETS, TOWEL_LABELS, TOWEL_MIN_SCORE } from "@/lib/photo-check/config";
import { proxy } from "@/proxy";

const ledger = JSON.parse(readFileSync("lab/assets.json", "utf8"));
const component = readFileSync("src/components/lab/PhotoCheck.tsx", "utf8");
const nextConfig = readFileSync("next.config.ts", "utf8");

/** 幅 w・高さ h の RGBA。f(x, y) が [r, g, b] を返す */
function image(w: number, h: number, f: (x: number, y: number) => [number, number, number]) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [r, g, b] = f(x, y);
      data.set([r, g, b, 255], (y * w + x) * 4);
    }
  return data;
}
const gradient = image(9, 8, (x) => [x * 28, x * 28, x * 28]);
const reversed = image(9, 8, (x) => [255 - x * 28, 255 - x * 28, 255 - x * 28]);

describe("開発用の試作は本番で開かない（Issue #38）", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("Vercel の本番では閉じ、Preview では開く", () => {
    expect(isLabEnabled({ VERCEL_ENV: "production", NODE_ENV: "production" })).toBe(false);
    // 本番では OHURO_LAB を付けても開かない
    expect(isLabEnabled({ VERCEL_ENV: "production", OHURO_LAB: "1" })).toBe(false);
    expect(isLabEnabled({ VERCEL_ENV: "preview", NODE_ENV: "production" })).toBe(true);
  });

  it("Vercel 以外では、開発サーバーか OHURO_LAB=1 のときだけ開く", () => {
    expect(isLabEnabled({ NODE_ENV: "production" })).toBe(false);
    expect(isLabEnabled({ NODE_ENV: "production", OHURO_LAB: "1" })).toBe(true);
    expect(isLabEnabled({ NODE_ENV: "development" })).toBe(true);
    expect(isLabEnabled({})).toBe(false);
  });

  it("本番ではページと判定用のファイルの両方が 404 になる", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    for (const path of ["/lab", "/lab/photo-check", LAB_ASSETS.model, `${LAB_ASSETS.wasmBase}/vision_wasm_internal.wasm`]) {
      const res = await proxy(new NextRequest(`https://ohuro-quest.com${path}`));
      expect(res.status, path).toBe(404);
    }
  });

  it("Preview では通す。/lab 以外のパスには関わらない", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    expect((await proxy(new NextRequest("https://example.vercel.app/lab/photo-check"))).status).toBe(200);
    expect(isLabPath("/laboratory")).toBe(false);
    expect(isLabPath("/")).toBe(false);
  });

  it("ページ自身も、開けないときは 404 にする（proxy に加えた二重の確認）", () => {
    const page = readFileSync("src/app/lab/photo-check/page.tsx", "utf8");
    expect(page).toMatch(/if \(!isLabEnabled\(\)\) notFound\(\);/);
    expect(page).toContain("index: false");
  });
});

describe("方式 C: 2 枚の写真の比較（仮のしきい値）", () => {
  it("同じ画素なら、ハッシュの違いは 0・色の重なりは 1 で「ほぼ同じ」", () => {
    const a = { hash: differenceHash(gradient, 9, 8), histogram: colorHistogram(gradient) };
    const r = compareFeatures(a, { hash: [...a.hash], histogram: [...a.histogram] });
    expect(r).toMatchObject({ hashDistance: 0, hashBits: 64, verdict: "nearly-same" });
    expect(r.colorOverlap).toBeCloseTo(1);
  });

  it("明るさの並びが逆なら、ハッシュはすべて違い「違う写真」", () => {
    const a = { hash: differenceHash(gradient, 9, 8), histogram: colorHistogram(gradient) };
    const b = { hash: differenceHash(reversed, 9, 8), histogram: colorHistogram(reversed) };
    expect(hammingDistance(a.hash, b.hash)).toBe(64);
    expect(compareFeatures(a, b).verdict).toBe("different");
  });

  it("形が同じでも色が大きく違えば「違う写真」", () => {
    const red = image(9, 8, (x) => [x * 28, 0, 0]);
    const blue = image(9, 8, (x) => [0, 0, x * 28]);
    const a = { hash: differenceHash(red, 9, 8), histogram: colorHistogram(red) };
    const b = { hash: differenceHash(blue, 9, 8), histogram: colorHistogram(blue) };
    expect(hammingDistance(a.hash, b.hash)).toBe(0);
    expect(histogramOverlap(a.histogram, b.histogram)).toBeLessThan(COMPARE_THRESHOLDS.minColorOverlap);
    expect(compareFeatures(a, b).verdict).toBe("different");
  });

  it("色の分布は合計 1 で、長さの違う特徴は比べない", () => {
    const h = colorHistogram(gradient);
    expect(h).toHaveLength(64);
    expect(h.reduce((s, v) => s + v, 0)).toBeCloseTo(1);
    expect(() => hammingDistance([1, 0], [1])).toThrow();
    expect(() => differenceHash(new Uint8ClampedArray(4), 9, 8)).toThrow();
  });
});

describe("方式 A: タオルらしさの判定（仮のしきい値）", () => {
  it("bath towel の確からしさがしきい値以上なら「タオルらしい」", () => {
    expect(judgeTowel([{ categoryName: "bath towel", score: TOWEL_MIN_SCORE }]).verdict).toBe("towel");
    expect(judgeTowel([{ categoryName: "bath towel", score: TOWEL_MIN_SCORE - 0.01 }]).verdict).toBe("not-sure");
    expect(judgeTowel([{ categoryName: "bathtub", score: 0.9 }])).toEqual({ verdict: "not-sure", towelScore: 0, parts: [] });
  });

  it("近いラベルの確からしさを合計して判定する（Issue #77 段階 1）", () => {
    const split = [
      { categoryName: "bath towel", score: 0.12 },
      { categoryName: "dishrag", score: 0.1 },
      { categoryName: "bathtub", score: 0.3 },
    ];
    expect(judgeTowel([{ categoryName: "bath towel", score: 0.12 }]).verdict).toBe("not-sure"); // 単独では足りない
    const j = judgeTowel(split);
    expect(j.verdict).toBe("towel");
    expect(j.towelScore).toBeCloseTo(0.22);
    expect(j.parts.map((c) => c.categoryName)).toEqual(["bath towel", "dishrag"]);
  });

  it("合計は 1 を超えず、ラベルは引数で差し替えられる", () => {
    expect(judgeTowel([{ categoryName: "bath towel", score: 0.9 }, { categoryName: "dishrag", score: 0.8 }]).towelScore).toBe(1);
    expect(judgeTowel([{ categoryName: "dishrag", score: 0.5 }], TOWEL_MIN_SCORE, ["bath towel"]).verdict).toBe("not-sure");
  });

  it("合算するラベルは bath towel を含み、モデルからは合算に足りる数の候補を受け取る", () => {
    expect(TOWEL_LABELS).toContain("bath towel");
    expect(CLASSIFY_MAX_RESULTS).toBeGreaterThan(5);
  });
});

describe("画像を外に出さない・残さない（Issue #38・DATA_HANDLING 3 章）", () => {
  it("判定用のファイルは自分のオリジンから読み、外部の CDN を指定しない", () => {
    expect(LAB_ASSETS.wasmBase.startsWith("/")).toBe(true);
    expect(LAB_ASSETS.model.startsWith("/")).toBe(true);
    expect(component).not.toMatch(/https?:\/\//);
  });

  it("画像を送る・保存する手段を使わない", () => {
    for (const api of ["fetch(", "XMLHttpRequest", "sendBeacon", "localStorage", "sessionStorage", "indexedDB", "caches.", "createObjectURL", "toDataURL", "toBlob"]) {
      expect(component, api).not.toContain(api);
    }
  });

  it("判定の後に、入力欄・画像・canvas を片付ける", () => {
    expect(component).toContain('input.value = ""');
    expect(component).toContain("bitmap.close()");
    expect(component).toMatch(/finally \{\s*wipe\(canvas\);/);
    expect(component).toMatch(/canvas\.width = 0;\s*canvas\.height = 0;/);
  });

  it("/lab では外部への通信を CSP で止める（MediaPipe の利用状況の送信を含む）", () => {
    expect(nextConfig).toContain(`"connect-src 'self'"`);
    expect(nextConfig).toContain(`"img-src 'self' data: blob:"`);
    expect(nextConfig).toMatch(/source: "\/lab\/:path\*", headers: \[\{ key: "Content-Security-Policy", value: LAB_CSP \}/);
  });

  it("撮影の案内は物だけを求め、結果を入浴の証明と言わない", () => {
    expect(component).toContain("人や体は写さないでください");
    expect(component).toContain("入浴したことの証明にはなりません");
    expect(component).toContain("タオルの端や、畳んだ形");
    expect(component).not.toMatch(/入浴を証明します|入浴の証明になります|科学的/);
  });
});

describe("外部の成果物の台帳（lab/assets.json・D-020）", () => {
  const sha = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));

  it("モデルのファイルは台帳のハッシュと一致し、利用条件を記録している", () => {
    const model = ledger.assets.find((a: { id: string }) => a.id === "efficientnet-lite0-int8");
    expect(sha(model.file)).toBe(model.sha256);
    expect(`/${model.file.replace(/^public\//, "")}`).toBe(LAB_ASSETS.model);
    expect(model.license).toBe("Apache-2.0");
    expect(model.source).toMatch(/^https:\/\//);
  });

  it("MediaPipe は台帳と同じ版に固定し、利用条件を記録している", () => {
    const mp = ledger.assets.find((a: { id: string }) => a.id === "mediapipe-tasks-vision");
    expect(pkg.dependencies["@mediapipe/tasks-vision"]).toBe(mp.version);
    expect(mp.license).toBe("Apache-2.0");
    for (const f of mp.served) expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("build と dev の前に WASM を自前の配信場所へ写す", () => {
    expect(pkg.scripts.prebuild).toBe("node scripts/lab/copy-mediapipe-wasm.mjs");
    expect(pkg.scripts.predev).toBe("node scripts/lab/copy-mediapipe-wasm.mjs");
    expect(readFileSync(".gitignore", "utf8")).toContain("public/lab/mediapipe/");
  });
});
