// 写真チェックの試作（Issue #38・G1-2）の設定。
// しきい値はすべて【仮】。試作の測定（GATE_1_CANDIDATES の T1・T2）で見直す。確定には DECISIONS.md の承認が要る。

/** 判定に使うファイル（自前のオリジンから配る。外部の CDN からは読まない） */
export const LAB_ASSETS = {
  /** `scripts/lab/copy-mediapipe-wasm.mjs` が build・dev の前に node_modules から写す */
  wasmBase: "/lab/mediapipe/wasm",
  /** MediaPipe の EfficientNet-Lite0（int8）。出所とハッシュは lab/assets.json */
  model: "/lab/models/efficientnet_lite0_int8.tflite",
  /** 自分のタオルの登録（Issue #86）に使う、特徴を出すモデル（MediaPipe Image Embedder MobileNetV3-Small）。出所とハッシュは lab/assets.json */
  embedder: "/lab/models/mobilenet_v3_small_embedder.tflite",
} as const;

/** 判定に使うモデルの版（lab/assets.json の id） */
export const CLASSIFIER_VERSION = "efficientnet-lite0-int8";

/** 登録した特徴に添えるモデルの名前（別のモデルの特徴とは比べない） */
export const EMBEDDER_ID = "mobilenet_v3_small";

/** 判定の前に縮める長い辺の画素数【仮】 */
export const MAX_SIDE = 512;

/** 方式 A: 「タオルらしい」とする確からしさ（下の各ラベルの合計）の下限【仮】 */
export const TOWEL_MIN_SCORE = 0.2;
export const TOWEL_LABEL = "bath towel";
/**
 * 「タオルらしい」の判定に合算するラベル【仮】（Issue #77 段階 1）。
 * 柄のあるタオルは「bath towel」に確からしさが集まらず、近いラベルに散ることがあるため、合計で見る。
 * どのラベルを入れるかは、評価用の写真での測定で決める（確定には DECISIONS.md の承認が要る）。
 */
export const TOWEL_LABELS: readonly string[] = [TOWEL_LABEL, "dishrag", "handkerchief"];
/** 判定（合算）に使う候補の数（画面に出すのは上位 DISPLAY_TOP だけ） */
export const CLASSIFY_MAX_RESULTS = 20;
export const DISPLAY_TOP = 5;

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
  /** 合算に使ったラベルの確からしさの合計（1 を超えない） */
  towelScore: number;
  /** 合計に入ったラベルとその確からしさ（0 のものは含めない） */
  parts: Category[];
};

/** 候補のうち TOWEL_LABELS の確からしさを合計して「タオルらしいか」を決める。入浴の証明ではない */
export function judgeTowel(
  categories: readonly Category[],
  minScore = TOWEL_MIN_SCORE,
  labels: readonly string[] = TOWEL_LABELS,
): TowelJudgement {
  const parts = categories.filter((c) => labels.includes(c.categoryName) && c.score > 0);
  const towelScore = Math.min(1, parts.reduce((sum, c) => sum + c.score, 0));
  return { verdict: towelScore >= minScore ? "towel" : "not-sure", towelScore, parts };
}

/**
 * モデルが返した全ラベルの候補（確からしさの高い順）から、判定に使う上位 CLASSIFY_MAX_RESULTS 件と、
 * `bath towel` の確からしさを取り出す。`bath towel` が上位に入らなくても、実際の値を返す（Issue #87 の記録用）
 */
export function summarizeCategories(all: readonly Category[], max = CLASSIFY_MAX_RESULTS): { categories: Category[]; bathTowelScore: number } {
  const sorted = [...all].sort((a, b) => b.score - a.score);
  return {
    categories: sorted.slice(0, max),
    bathTowelScore: all.find((c) => c.categoryName === TOWEL_LABEL)?.score ?? 0,
  };
}
