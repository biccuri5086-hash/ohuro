"use client";

// 写真チェックの認識精度を、まとめて測る画面（Issue #77・G1-5、#39・G1-3）。開発用で、本番では開けない（src/proxy.ts）。
// - 評価用の写真（G1-5_EVAL_PLAN.md 2 章の 3 区分）を端末の中だけで 1 枚ずつ判定し、数値だけを画面の状態に持つ
// - 画像・ファイル名・特徴は持たない。送信しない。端末にも残さない（CSV を保存するのは、相談役がボタンを押したときだけで、中身は数値だけ）
// - 結果は測定の条件つきの値で、精度を保証しない。各区分 60 枚がそろうまでは「仮」（D-024）

import { useEffect, useRef, useState } from "react";
import type { ImageClassifier } from "@mediapipe/tasks-vision";
import { TOWEL_LABELS, TOWEL_MIN_SCORE } from "@/lib/photo-check/config";
import {
  EVAL_CATEGORIES,
  EVAL_CATEGORY_LABEL,
  EVAL_TARGET,
  EVAL_TARGET_PER_CATEGORY,
  summarizeEval,
  thresholdSweep,
  timingStats,
  toEvalCsv,
  toEvalRecord,
  runEvalBatch,
  type CategorySummary,
  type EvalCategory,
  type EvalRecord,
  type ScoreKind,
} from "@/lib/photo-check/eval";
import { classifyTimed, createClassifier, drawToCanvas, wipe } from "./PhotoCheck";
import styles from "./PhotoCheck.module.css";

const pct = (v: number | null) => (v === null ? "—" : `${(v * 100).toFixed(1)}%`);

const KIND_LABEL: Record<ScoreKind, string> = {
  combined: `近いラベルの合算（今の判定: ${TOWEL_LABELS.join("・")}）`,
  bathTowel: "bath towel だけ（段階 1 の前の判定）",
};

export default function PhotoEval() {
  const classifierRef = useRef<Promise<ImageClassifier> | null>(null);
  // 画面を離れたら、実行中の一括処理を止める（残りの写真を読み込まず、参照も手放す）
  const unmountedRef = useRef(false);
  const [loadMs, setLoadMs] = useState<number | null>(null);
  const [records, setRecords] = useState<EvalRecord[]>([]);
  const [progress, setProgress] = useState<{ category: EvalCategory; done: number; total: number } | null>(null);
  const [failed, setFailed] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      void classifierRef.current?.then((c) => c.close()).catch(() => undefined);
      classifierRef.current = null;
    };
  }, []);

  function getClassifier() {
    if (!classifierRef.current) {
      classifierRef.current = createClassifier().then(({ classifier, ms }) => {
        setLoadMs(ms);
        return classifier;
      });
      classifierRef.current.catch(() => {
        classifierRef.current = null;
      });
    }
    return classifierRef.current;
  }

  async function onFiles(category: EvalCategory, input: HTMLInputElement) {
    const files: (File | undefined)[] = Array.from(input.files ?? []);
    // 選んだファイルへの参照を入力欄に残さない
    input.value = "";
    const total = files.length;
    if (total === 0) return;
    const cancelled = () => unmountedRef.current;
    setError(null);
    setProgress({ category, done: 0, total });
    let classifier: ImageClassifier;
    try {
      classifier = await getClassifier();
    } catch {
      files.length = 0;
      if (cancelled()) return;
      setProgress(null);
      setError("判定の準備ができませんでした。ページを読み込み直してください。");
      return;
    }
    const result = await runEvalBatch(files, cancelled, async (file, i) => {
      const canvas = document.createElement("canvas");
      try {
        await drawToCanvas(file, canvas);
        if (cancelled()) return;
        const { categories, ms } = classifyTimed(classifier, canvas);
        const record = toEvalRecord(category, categories, ms);
        setRecords((rs) => [...rs, record]);
      } catch {
        if (!cancelled()) setFailed((n) => n + 1);
      } finally {
        wipe(canvas);
        if (!cancelled()) setProgress({ category, done: i + 1, total });
      }
    });
    if (!result.cancelled) setProgress(null);
  }

  function onDownload() {
    const blob = new Blob([toEvalCsv(records)], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "photo-eval-results.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  function onClear() {
    setRecords([]);
    setFailed(0);
    setError(null);
  }

  const working = progress !== null;
  const timing = timingStats(records);

  return (
    <div>
      <ul className={styles.notice}>
        <li>この画面は開発用の試作です。本番には出しません。評価計画は docs/gates/G1-5_EVAL_PLAN.md です。</li>
        <li>判定はこの端末の中だけで行い、画像は送信も保存もしません。画面に残すのは判定の数値だけです。</li>
        <li>結果は、この写真・この端末での測定値です。精度を保証するものではありません。各区分 {EVAL_TARGET_PER_CATEGORY} 枚がそろうまでは「仮」です。</li>
      </ul>

      <p className={styles.guide}>タオルなどの「物」だけの写真を選んでください。人や体が写った写真は選ばないでください。</p>

      {EVAL_CATEGORIES.map((category) => (
        <section key={category} className={styles.slot} aria-busy={progress?.category === category}>
          <h2>{EVAL_CATEGORY_LABEL[category]}</h2>
          <div className={styles.actions}>
            <label className={`button-primary ${styles.file}`}>
              写真をまとめて選ぶ
              <input
                type="file"
                accept="image/*"
                multiple
                disabled={working}
                onChange={(e) => void onFiles(category, e.currentTarget)}
                data-testid={`eval-${category}`}
              />
            </label>
          </div>
          <p data-testid={`eval-count-${category}`}>
            判定した枚数: {records.filter((r) => r.category === category).length} 枚（目標 {EVAL_TARGET_PER_CATEGORY} 枚）
          </p>
          {progress?.category === category && (
            <p role="status">
              {loadMs === null ? "判定の準備をしています（初回は約 20MB を読み込みます）…" : `判定しています… ${progress.done} / ${progress.total}`}
            </p>
          )}
        </section>
      ))}

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {failed > 0 && <p role="status">判定できなかった写真: {failed} 枚（集計に入れていません）</p>}

      {records.length > 0 && (
        <section className={styles.slot} data-testid="eval-summary">
          <h2>結果（しきい値 {TOWEL_MIN_SCORE}【仮】）</h2>
          {(["combined", "bathTowel"] as const).map((kind) => (
            <SummaryTable key={kind} title={KIND_LABEL[kind]} rows={summarizeEval(records, TOWEL_MIN_SCORE, kind)} />
          ))}
          <p className={styles.meta}>
            目標（D-022）: タオルは認識率 {EVAL_TARGET.minRecognitionRate * 100}% 以上、タオルでないものは誤って通す割合 {EVAL_TARGET.maxFalsePassRate * 100}% 以下。
            目標との対照は測った割合で見ます（D-023）。区間は Clopper-Pearson 法の片側 95% です。
          </p>

          <h3>しきい値を変えたときの割合（参考・合算）</h3>
          <p className={styles.meta}>しきい値を決めるものではありません。変えるには DECISIONS.md の承認が要ります。</p>
          <table className={styles.table} data-testid="eval-sweep">
            <thead>
              <tr>
                <th>しきい値</th>
                {EVAL_CATEGORIES.map((c) => (
                  <th key={c}>{EVAL_CATEGORY_LABEL[c]}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {thresholdSweep(records).map((row) => (
                <tr key={row.threshold}>
                  <td>{row.threshold}</td>
                  {EVAL_CATEGORIES.map((c) => (
                    <td key={c}>{pct(row.rates[c])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>

          {timing && (
            <p data-testid="eval-timing">
              判定にかかった時間（準備を除く・{timing.n} 枚）: 中央値 {timing.medianMs} ms・90% 点 {timing.p90Ms} ms・最大 {timing.maxMs} ms
              {loadMs !== null && <>／準備にかかった時間 {loadMs} ms</>}
            </p>
          )}

          <div className={styles.actions}>
            <button type="button" className="button-primary" onClick={onDownload} disabled={working} data-testid="eval-download">
              数値を CSV で保存する
            </button>
            <button type="button" className={`button-primary ${styles.secondary}`} onClick={onClear} disabled={working} data-testid="eval-clear">
              結果を消す
            </button>
          </div>
          <p className={styles.meta}>CSV に入るのは、番号・区分・確からしさ・判定・時間だけです。画像やファイル名は入りません。</p>
        </section>
      )}

      <p className={styles.meta}>モデル: EfficientNet-Lite0（int8・MediaPipe）。しきい値・合算するラベルはすべて仮の値です。</p>
    </div>
  );
}

function SummaryTable({ title, rows }: { title: string; rows: CategorySummary[] }) {
  return (
    <>
      <h3>{title}</h3>
      <table className={styles.table}>
        <thead>
          <tr>
            <th>区分</th>
            <th>枚数</th>
            <th>タオルらしい</th>
            <th>割合</th>
            <th>区間</th>
            <th>目標との対照</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.category} data-testid={`eval-row-${r.category}`}>
              <td>{EVAL_CATEGORY_LABEL[r.category]}</td>
              <td>{r.n}</td>
              <td>{r.passed}</td>
              <td>{pct(r.rate)}</td>
              <td>{r.bound === null ? "—" : r.category === "not-towel" ? `上限 ${pct(r.bound)}` : `下限 ${pct(r.bound)}`}</td>
              <td>
                {r.meetsTarget === null ? "—" : r.meetsTarget ? "満たす" : "満たさない"}
                {r.n > 0 && r.provisional && "（仮）"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
