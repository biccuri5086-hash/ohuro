// 方式 C: 2 枚の写真の比較（機械学習なし。Issue #38・G1-2）。
// 画像そのものは持たず、縮小した画素から作った「特徴」（ハッシュと色の分布）だけを比べる。
// 結果は「同じ写真の使い回しの手がかり」であり、入浴の証明ではない（PHOTO-8）。

import { COMPARE_THRESHOLDS } from "./config";

/** RGBA の画素の並び（ImageData.data と同じ形） */
export type Rgba = ArrayLike<number>;

export type PhotoFeatures = {
  /** 差分ハッシュ（dHash）。0/1 の並び */
  hash: number[];
  /** 色の分布（合計 1） */
  histogram: number[];
};

const gray = (p: Rgba, i: number) => 0.299 * p[i]! + 0.587 * p[i + 1]! + 0.114 * p[i + 2]!;

/** 差分ハッシュ。幅 width・高さ height に縮小した画素から、横に隣り合う明るさの大小を並べる（(width-1)×height ビット） */
export function differenceHash(pixels: Rgba, width: number, height: number): number[] {
  if (pixels.length < width * height * 4) throw new Error("画素の数が足りません");
  const bits: number[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width - 1; x++) {
      const i = (y * width + x) * 4;
      bits.push(gray(pixels, i) > gray(pixels, i + 4) ? 1 : 0);
    }
  }
  return bits;
}

export function hammingDistance(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length) throw new Error("ハッシュの長さが違います");
  let d = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++;
  return d;
}

/** 色の分布。R・G・B をそれぞれ bins 段階に分け、bins^3 個の箱で数える（合計 1） */
export function colorHistogram(pixels: Rgba, bins = 4): number[] {
  const hist = new Array<number>(bins ** 3).fill(0);
  const n = Math.floor(pixels.length / 4);
  if (n === 0) return hist;
  const bin = (v: number) => Math.min(bins - 1, Math.floor((v * bins) / 256));
  for (let i = 0; i < n * 4; i += 4) {
    hist[bin(pixels[i]!) * bins * bins + bin(pixels[i + 1]!) * bins + bin(pixels[i + 2]!)]! += 1;
  }
  return hist.map((c) => c / n);
}

/** 2 つの色の分布の重なり（0〜1。1 で同じ） */
export function histogramOverlap(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length) throw new Error("分布の長さが違います");
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.min(a[i]!, b[i]!);
  return s;
}

export type CompareResult = {
  hashDistance: number;
  hashBits: number;
  colorOverlap: number;
  /** nearly-same: ほぼ同じ写真の可能性 / different: 違う写真 */
  verdict: "nearly-same" | "different";
};

export function compareFeatures(
  a: PhotoFeatures,
  b: PhotoFeatures,
  th: { maxHashDistance: number; minColorOverlap: number } = COMPARE_THRESHOLDS,
): CompareResult {
  const hashDistance = hammingDistance(a.hash, b.hash);
  const colorOverlap = histogramOverlap(a.histogram, b.histogram);
  const nearlySame = hashDistance <= th.maxHashDistance && colorOverlap >= th.minColorOverlap;
  return { hashDistance, hashBits: a.hash.length, colorOverlap, verdict: nearlySame ? "nearly-same" : "different" };
}
