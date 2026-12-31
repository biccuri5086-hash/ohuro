// 写真の画素を、判定のモデル（EfficientNet-Lite0 int8）の入力に変える（Issue #136）。
// Web 版（MediaPipe Image Classifier）は中で同じ変換をしている。アプリは TFLite を直接動かすため、ここで同じ計算をする。
// MediaPipe（OpenCV の warpPerspective）に合わせている点:
//  - 縦横比は保たず、画像の全体を 224×224 に引き伸ばす（余白も切り取りもない）
//  - 出力の (x, y) は、元の (x × 幅 / 224, y × 高さ / 224) を見る（画素の中心の 0.5 のずれは補正しない。縮小のときの平均化もしない）
//  - 位置は 1/32 画素に丸め、周りの 4 画素を混ぜる。端からはみ出す分は端の画素を使う
//  - 入力は 0〜255 の RGB のまま（正規化はモデルの量子化に含まれている）
// MediaPipe に実際に入る値との一致は tests/e2e/photo-app-parity.spec.ts で確かめる（記録は docs/gates/G1-6_APP_PORT.md）。
import type { Rgba } from "./compare";

/** モデルの入力の一辺（画素） */
export const MODEL_INPUT_SIZE = 224;
/** 位置の細かさ（1/32 画素。OpenCV の INTER_TAB_SIZE） */
const STEPS = 32;

/** 1 方向の、読む位置（両隣の番号と、右・下側の重み 0〜31） */
function samplePositions(length: number): { from: number; to: number; weight: number }[] {
  return Array.from({ length: MODEL_INPUT_SIZE }, (_, i) => {
    const fixed = Math.round((i * length * STEPS) / MODEL_INPUT_SIZE);
    const from = Math.floor(fixed / STEPS);
    return { from: Math.min(from, length - 1), to: Math.min(from + 1, length - 1), weight: fixed % STEPS };
  });
}

/** RGBA の画素（幅 width・高さ height）から、モデルの入力（224×224 の RGB。各 0〜255）を作る */
export function toModelInput(pixels: Rgba, width: number, height: number): Uint8Array<ArrayBuffer> {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw new Error("画像の大きさが正しくありません");
  if (pixels.length !== width * height * 4) throw new Error("画素の数が合いません");
  const xs = samplePositions(width);
  const ys = samplePositions(height);
  const out = new Uint8Array(MODEL_INPUT_SIZE * MODEL_INPUT_SIZE * 3);
  let o = 0;
  for (const y of ys) {
    for (const x of xs) {
      const a = (y.from * width + x.from) * 4;
      const b = (y.from * width + x.to) * 4;
      const c = (y.to * width + x.from) * 4;
      const d = (y.to * width + x.to) * 4;
      for (let ch = 0; ch < 3; ch++) {
        const top = pixels[a + ch]! * (STEPS - x.weight) + pixels[b + ch]! * x.weight;
        const bottom = pixels[c + ch]! * (STEPS - x.weight) + pixels[d + ch]! * x.weight;
        out[o++] = (top * (STEPS - y.weight) + bottom * y.weight + (STEPS * STEPS) / 2) >> 10;
      }
    }
  }
  return out;
}
