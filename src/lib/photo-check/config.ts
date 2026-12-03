// 写真チェックの試作（Issue #38・G1-2）の設定。
// しきい値はすべて【仮】。試作の測定（GATE_1_CANDIDATES の T1・T2）で見直す。確定には DECISIONS.md の承認が要る。

/** 判定に使うファイル（自前のオリジンから配る。外部の CDN からは読まない） */
export const LAB_ASSETS = {
  /** `scripts/lab/copy-mediapipe-wasm.mjs` が build・dev の前に node_modules から写す */
  wasmBase: "/lab/mediapipe/wasm",
  /** MediaPipe の EfficientNet-Lite0（int8）。出所とハッシュは lab/assets.json */
  model: "/lab/models/efficientnet_lite0_int8.tflite",
} as const;

/** 判定の前に縮める長い辺の画素数【仮】 */
export const MAX_SIDE = 512;

/** 方式 A: 「タオルらしい」とする「bath towel」の確からしさの下限【仮】 */
export const TOWEL_MIN_SCORE = 0.2;
export const TOWEL_LABEL = "bath towel";

/** 方式 C: 「ほぼ同じ写真」とする条件【仮】（ハッシュは 64 ビット中の違い、色は分布の重なり） */
export const COMPARE_THRESHOLDS = { maxHashDistance: 6, minColorOverlap: 0.85 } as const;

/** 結果の表示に使う日本語名（ImageNet の 1000 種類のうち、お風呂まわりで出そうなものだけ） */
export const LABEL_JA: Readonly<Record<string, string>> = {
  "bath towel": "バスタオル",
  "paper towel": "キッチンペーパー",
  bathtub: "浴槽",
  tub: "たらい",
  bucket: "バケツ",
  washbasin: "洗面台",
  "shower curtain": "シャワーカーテン",
  "toilet tissue": "トイレットペーパー",
  dishrag: "ふきん",
  "soap dispenser": "ソープディスペンサー",
};

export type Category = { categoryName: string; score: number };

export type TowelJudgement = {
  verdict: "towel" | "not-sure";
  towelScore: number;
};

/** 上位の候補から「タオルらしいか」を決める。入浴の証明ではない */
export function judgeTowel(categories: readonly Category[], minScore = TOWEL_MIN_SCORE): TowelJudgement {
  const towelScore = categories.find((c) => c.categoryName === TOWEL_LABEL)?.score ?? 0;
  return { verdict: towelScore >= minScore ? "towel" : "not-sure", towelScore };
}
