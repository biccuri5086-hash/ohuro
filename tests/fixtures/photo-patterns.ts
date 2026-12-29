// 写真チェックの前処理のテストに使う、計算で作った模様（人物・写真を含まない。Issue #136）。
export type Pattern = { name: string; width: number; height: number; seed: number };

export const PATTERNS: readonly Pattern[] = [
  { name: "横長 512x384", width: 512, height: 384, seed: 1 },
  { name: "縦長 384x512", width: 384, height: 512, seed: 2 },
  { name: "細長い 512x120", width: 512, height: 120, seed: 3 },
  { name: "224 より小さい 100x80", width: 100, height: 80, seed: 4 },
  { name: "同じ大きさ 224x224", width: 224, height: 224, seed: 5 },
  { name: "割り切れない 500x333", width: 500, height: 333, seed: 6 },
];

/** 模様の RGBA（不透明） */
export function drawPattern({ width, height, seed }: Pattern): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      out[i] = (x * 7 + y * 3 + seed * 31) % 256;
      out[i + 1] = (Math.floor((x * x) / 17) + y * 5 + seed * 11) % 256;
      out[i + 2] = (((Math.floor(x / 8) + Math.floor(y / 8)) % 2) * 200 + seed * 5) % 256;
      out[i + 3] = 255;
    }
  }
  return out;
}
