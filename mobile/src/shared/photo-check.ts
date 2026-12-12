// Web（Next.js）と共有する写真チェックの計算の入口（D-037・Issue #135）。
// 中身は ../../../src/lib/photo-check にある 1 つだけを使い、アプリ側にコピーしない。
// 画像そのものは扱わない（縮小した画素から作った特徴だけを比べる。PHOTO-4〜8）。
export { compareFeatures, colorHistogram, differenceHash, type PhotoFeatures } from "../../../src/lib/photo-check/compare";
export { judgeTowel, COMPARE_THRESHOLDS, TOWEL_MIN_SCORE } from "../../../src/lib/photo-check/config";
