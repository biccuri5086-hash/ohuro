// 写真チェックの認識精度を、まとめて測るための計算（Issue #77・G1-5、#39・G1-3）。画面・環境に依存しない。
// - 評価計画は docs/gates/G1-5_EVAL_PLAN.md（D-022・D-023・D-024）。区分ごとに件数・割合・区間（片側 95%）を出す
// - 扱うのは判定の数値だけ。画像・ファイル名・特徴は受け取らない
// - 結果は測定の条件つきの値であり、精度を保証しない。各区分の目標枚数（60 枚）がそろうまでは「仮」

import { judgeTowel, summarizeCategories, TOWEL_LABEL, TOWEL_MIN_SCORE, type Category } from "./config";

/** 評価用の写真の区分（G1-5_EVAL_PLAN.md 2 章） */
export const EVAL_CATEGORIES = ["towel-patterned", "towel-plain", "not-towel"] as const;
export type EvalCategory = (typeof EVAL_CATEGORIES)[number];

export const EVAL_CATEGORY_LABEL: Readonly<Record<EvalCategory, string>> = {
  "towel-patterned": "タオル・柄もの",
  "towel-plain": "タオル・無地",
  "not-towel": "タオルでないもの",
};

/** 各区分の目標枚数（D-023）。これに満たない区分の結果は「仮」（D-024） */
export const EVAL_TARGET_PER_CATEGORY = 60;
/** 目標（D-022）: 認識率 95% 以上・誤って通す割合 5% 以下。測った割合で判断する（D-023） */
export const EVAL_TARGET = { minRecognitionRate: 0.95, maxFalsePassRate: 0.05 } as const;
/** 区間の片側の有意水準（片側 95%） */
export const EVAL_ALPHA = 0.05;
/** 参考として並べる、しきい値の候補【仮】。しきい値の変更は DECISIONS.md の承認が要る */
export const EVAL_SWEEP_THRESHOLDS: readonly number[] = [0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5];

/** 1 枚の写真の判定の数値（画像は含めない） */
export type EvalRecord = {
  category: EvalCategory;
  /** `bath towel` だけの確からしさ（段階 1 の前の判定） */
  bathTowelScore: number;
  /** 近いラベルの合算（段階 1 の判定。TOWEL_LABELS） */
  combinedScore: number;
  /** 判定にかかった時間（準備の時間を含まない） */
  classifyMs: number;
};

/** 判定の方法: 合算（今の判定）か、bath towel だけ（段階 1 の前） */
export type ScoreKind = "combined" | "bathTowel";

/** モデルが返した全ラベルの確からしさから、評価用の数値を作る（試作の画面と同じ判定） */
export function toEvalRecord(category: EvalCategory, all: readonly Category[], classifyMs: number): EvalRecord {
  const { categories, bathTowelScore } = summarizeCategories(all);
  return { category, bathTowelScore, combinedScore: judgeTowel(categories).towelScore, classifyMs };
}

function scoreOf(r: EvalRecord, kind: ScoreKind): number {
  return kind === "combined" ? r.combinedScore : r.bathTowelScore;
}

/** 0〜n の対数階乗の表 */
function logFactorials(n: number): number[] {
  const t = [0];
  for (let i = 1; i <= n; i++) t.push(t[i - 1]! + Math.log(i));
  return t;
}

/** 二項分布 B(n, p) で X ≤ k の確率 */
function binomialCdf(k: number, n: number, p: number, lf: number[]): number {
  if (k < 0) return 0;
  if (k >= n) return 1;
  if (p <= 0) return 1;
  if (p >= 1) return 0;
  let sum = 0;
  for (let i = 0; i <= k; i++) sum += Math.exp(lf[n]! - lf[i]! - lf[n - i]! + i * Math.log(p) + (n - i) * Math.log(1 - p));
  return Math.min(1, sum);
}

/** 単調な関数 f が target を横切る p を二分法で探す（f は p について単調） */
function bisect(f: (p: number) => number, target: number, increasing: boolean): number {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    const v = f(mid);
    if (increasing ? v < target : v > target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

function assertCounts(k: number, n: number) {
  if (!Number.isInteger(k) || !Number.isInteger(n) || n <= 0 || k < 0 || k > n) throw new Error(`件数が不正です（${k} / ${n}）`);
}

/** Clopper-Pearson 法の片側の下限（n 件中 k 件のとき、本当の割合はこれ以上と言える。片側 1 − alpha） */
export function clopperPearsonLower(k: number, n: number, alpha = EVAL_ALPHA): number {
  assertCounts(k, n);
  if (k === 0) return 0;
  const lf = logFactorials(n);
  // P(X ≥ k | p) = 1 − P(X ≤ k − 1 | p) が alpha になる p。p について増える
  return bisect((p) => 1 - binomialCdf(k - 1, n, p, lf), alpha, true);
}

/** Clopper-Pearson 法の片側の上限（n 件中 k 件のとき、本当の割合はこれ以下と言える。片側 1 − alpha） */
export function clopperPearsonUpper(k: number, n: number, alpha = EVAL_ALPHA): number {
  assertCounts(k, n);
  if (k === n) return 1;
  const lf = logFactorials(n);
  // P(X ≤ k | p) が alpha になる p。p について減る
  return bisect((p) => binomialCdf(k, n, p, lf), alpha, false);
}

export type CategorySummary = {
  category: EvalCategory;
  /** 写真の枚数 */
  n: number;
  /** 「タオルらしい」と判定した枚数（タオルでないものでは、誤って通した枚数） */
  passed: number;
  /** passed / n（n が 0 なら null） */
  rate: number | null;
  /** タオルの区分は認識率の下限、タオルでないものは誤って通す割合の上限（片側 95%。n が 0 なら null） */
  bound: number | null;
  /** 測った割合が目標（D-022）を満たすか（n が 0 なら null） */
  meetsTarget: boolean | null;
  /** 目標枚数に満たない（結果は「仮」。D-024） */
  provisional: boolean;
};

/** 区分ごとに、件数・割合・区間・目標との対照を出す */
export function summarizeEval(records: readonly EvalRecord[], threshold = TOWEL_MIN_SCORE, kind: ScoreKind = "combined"): CategorySummary[] {
  return EVAL_CATEGORIES.map((category) => {
    const rs = records.filter((r) => r.category === category);
    const n = rs.length;
    const passed = rs.filter((r) => scoreOf(r, kind) >= threshold).length;
    const towel = category !== "not-towel";
    const rate = n === 0 ? null : passed / n;
    const bound = n === 0 ? null : towel ? clopperPearsonLower(passed, n) : clopperPearsonUpper(passed, n);
    const meetsTarget = rate === null ? null : towel ? rate >= EVAL_TARGET.minRecognitionRate : rate <= EVAL_TARGET.maxFalsePassRate;
    return { category, n, passed, rate, bound, meetsTarget, provisional: n < EVAL_TARGET_PER_CATEGORY };
  });
}

export type SweepRow = { threshold: number; rates: Record<EvalCategory, number | null> };

/** しきい値を変えたときの割合（参考。しきい値を決めるものではない） */
export function thresholdSweep(
  records: readonly EvalRecord[],
  kind: ScoreKind = "combined",
  thresholds: readonly number[] = EVAL_SWEEP_THRESHOLDS,
): SweepRow[] {
  return thresholds.map((threshold) => {
    const rates = Object.fromEntries(summarizeEval(records, threshold, kind).map((s) => [s.category, s.rate])) as Record<EvalCategory, number | null>;
    return { threshold, rates };
  });
}

export type TimingStats = { n: number; medianMs: number; p90Ms: number; maxMs: number };

/** 判定にかかった時間の中央値・90 パーセンタイル・最大（件数が 0 なら null） */
export function timingStats(records: readonly EvalRecord[]): TimingStats | null {
  if (records.length === 0) return null;
  const ms = records.map((r) => r.classifyMs).sort((a, b) => a - b);
  const at = (q: number) => ms[Math.min(ms.length - 1, Math.max(0, Math.ceil(q * ms.length) - 1))]!;
  return { n: ms.length, medianMs: at(0.5), p90Ms: at(0.9), maxMs: ms[ms.length - 1]! };
}

/** 数値だけの CSV（番号・区分・確からしさ・判定・時間）。画像・ファイル名は含めない */
export function toEvalCsv(records: readonly EvalRecord[], threshold = TOWEL_MIN_SCORE): string {
  const head = ["no", "category", "bath_towel_score", "combined_score", "passed_combined", "passed_bath_towel_only", "classify_ms"];
  const rows = records.map((r, i) =>
    [
      i + 1,
      r.category,
      r.bathTowelScore.toFixed(4),
      r.combinedScore.toFixed(4),
      r.combinedScore >= threshold ? 1 : 0,
      r.bathTowelScore >= threshold ? 1 : 0,
      r.classifyMs,
    ].join(","),
  );
  return [`# threshold=${threshold} label=${TOWEL_LABEL}+合算`, head.join(","), ...rows].join("\n") + "\n";
}

export type BatchResult = { processed: number; cancelled: boolean };

/**
 * 写真を 1 枚ずつ処理する。各写真の前後で中止を確かめ、中止したら残りを処理しない。
 * 処理を終えた写真と、中止で処理しなかった写真への参照は、配列から外して手放す
 * （画面を離れた後に、写真を持ち続けたり読み込み続けたりしないため。DATA_HANDLING.md「判定に必要な間だけ」）
 */
export async function runEvalBatch<T>(
  items: (T | undefined)[],
  isCancelled: () => boolean,
  step: (item: T, index: number) => Promise<void>,
): Promise<BatchResult> {
  let processed = 0;
  try {
    for (let i = 0; i < items.length; i++) {
      if (isCancelled()) return { processed, cancelled: true };
      const item = items[i];
      items[i] = undefined;
      if (item === undefined) continue;
      await step(item, i);
      processed++;
    }
    return { processed, cancelled: isCancelled() };
  } finally {
    items.length = 0;
  }
}
