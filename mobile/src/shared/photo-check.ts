// Web（Next.js）と共有する写真チェックの計算の入口（D-037・Issue #135）。
// 中身は ../../../src/lib/photo-check にある 1 つだけを使い、アプリ側にコピーしない。
// 画像の画素は端末の中で計算に使うだけで、保存・送信しない（PHOTO-4〜8）。
export { compareFeatures, colorHistogram, differenceHash, type PhotoFeatures } from "../../../src/lib/photo-check/compare";
export { judgeTowel, COMPARE_THRESHOLDS, MAX_SIDE, TOWEL_MIN_SCORE } from "../../../src/lib/photo-check/config";
export { MODEL_INPUT_SIZE } from "../../../src/lib/photo-check/preprocess";
export type { PhotoJudgement } from "../../../src/lib/photo-check/postprocess";
export { runPhotoCheck, type PhotoDevice, type PhotoOutcome, type TowelModel } from "../../../src/lib/photo-check/flow";
export { parsePhotoPass, serializePhotoPass, type PhotoPass } from "../../../src/lib/photo-check/passed";
export {
  addAttempt,
  attemptsLeft,
  parseAttempts,
  photoDay,
  serializeAttempts,
  type PhotoAttempts,
} from "../../../src/lib/photo-check/attempts";
