// モデル（EfficientNet-Lite0 int8）の出力を、Web 版と同じ形の候補と判定に変える（Issue #136）。
// 結果はチェックの手助けで、入浴の証明ではない（PHOTO-8）。
import { CLASSIFIER_VERSION, judgeTowel, summarizeCategories, type Category, type TowelJudgement } from "./config";
import { CLASSIFIER_LABELS } from "./labels.generated";

/** 出力の量子化（モデルのファイルに書かれている値。確からしさ = 値 × scale、zeroPoint は 0） */
export const MODEL_OUTPUT_SCALE = 1 / 256;

export type PhotoJudgement = {
  verdict: TowelJudgement["verdict"];
  /** タオルらしさ（近いラベルの確からしさの合計。0〜1） */
  towelScore: number;
  /** `bath towel` の確からしさ（0〜1） */
  bathTowelScore: number;
  /** 判定に使ったモデルの版（lab/assets.json の id） */
  model: string;
};

/** モデルの出力（1000 種類の uint8）に、確からしさとラベルを付ける */
export function toCategories(output: Uint8Array): Category[] {
  if (output.length !== CLASSIFIER_LABELS.length) throw new Error("モデルの出力の数が、ラベルの数と合いません");
  return Array.from(output, (q, i) => ({ categoryName: CLASSIFIER_LABELS[i]!, score: q * MODEL_OUTPUT_SCALE }));
}

/** モデルの出力から「タオルらしいか」を決める（合算・しきい値【仮】は Web 版と同じ config.ts のもの） */
export function judgeModelOutput(output: Uint8Array): PhotoJudgement {
  const { categories, bathTowelScore } = summarizeCategories(toCategories(output));
  const { verdict, towelScore } = judgeTowel(categories);
  return { verdict, towelScore, bathTowelScore, model: CLASSIFIER_VERSION };
}
