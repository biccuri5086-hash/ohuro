"use client";

// 写真チェックの試作（Issue #38・G1-2。方式 A＋C）。開発用で、本番では開けない（src/proxy.ts）。
// - 画像は端末の中だけで判定し、送信・保存しない。判定が終わったら画像への参照を捨て、canvas を消す
// - 画像から作った「特徴」（ハッシュと色の分布）だけを、2 枚目との比較のために画面の状態として持つ
// - 結果は「チェックの手助け」であり、入浴の証明ではない（PHOTO-8）

import { useEffect, useRef, useState } from "react";
import type { ImageClassifier } from "@mediapipe/tasks-vision";
import { colorHistogram, compareFeatures, differenceHash, type CompareResult, type PhotoFeatures } from "@/lib/photo-check/compare";
import styles from "./PhotoCheck.module.css";
import { CLASSIFY_MAX_RESULTS, DISPLAY_TOP, judgeTowel, LAB_ASSETS, LABEL_JA, MAX_SIDE, type Category, type TowelJudgement } from "@/lib/photo-check/config";

type Slot = "before" | "after";

type PhotoResult = {
  categories: Category[];
  towel: TowelJudgement;
  classifyMs: number;
  features: PhotoFeatures;
};

const SLOT_LABEL: Record<Slot, string> = { before: "1 枚目（入浴前のつもり）", after: "2 枚目（入浴後のつもり）" };

/** canvas の中身を消し、大きさを 0 にする（画素を残さない） */
function wipe(canvas: HTMLCanvasElement) {
  canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
  canvas.width = 0;
  canvas.height = 0;
}

/** 縮小した画素から比較用の特徴を作る（作業用の canvas はすぐ消す） */
function extractFeatures(source: HTMLCanvasElement): PhotoFeatures {
  const small = document.createElement("canvas");
  try {
    const ctx = small.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("canvas が使えません");
    small.width = 9;
    small.height = 8;
    ctx.drawImage(source, 0, 0, 9, 8);
    const hash = differenceHash(ctx.getImageData(0, 0, 9, 8).data, 9, 8);
    small.width = 16;
    small.height = 16;
    ctx.drawImage(source, 0, 0, 16, 16);
    const histogram = colorHistogram(ctx.getImageData(0, 0, 16, 16).data);
    return { hash, histogram };
  } finally {
    wipe(small);
  }
}

/** 判定器を作る（WASM とモデルは自分のオリジンから読む）。かかった時間も返す */
async function createClassifier(): Promise<{ classifier: ImageClassifier; ms: number }> {
  const t0 = performance.now();
  const { FilesetResolver, ImageClassifier } = await import("@mediapipe/tasks-vision");
  const fileset = await FilesetResolver.forVisionTasks(LAB_ASSETS.wasmBase);
  const classifier = await ImageClassifier.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: LAB_ASSETS.model, delegate: "CPU" },
    runningMode: "IMAGE",
    maxResults: CLASSIFY_MAX_RESULTS,
  });
  return { classifier, ms: Math.round(performance.now() - t0) };
}

/** 判定して、上位の候補と、かかった時間（準備の時間を含まない）を返す */
function classifyTimed(classifier: ImageClassifier, canvas: HTMLCanvasElement): { categories: Category[]; ms: number } {
  const t0 = performance.now();
  const res = classifier.classify(canvas);
  const ms = Math.round(performance.now() - t0);
  const categories = (res.classifications[0]?.categories ?? []).map((c) => ({ categoryName: c.categoryName, score: c.score }));
  return { categories, ms };
}

export default function PhotoCheck() {
  const classifierRef = useRef<Promise<ImageClassifier> | null>(null);
  const [loadMs, setLoadMs] = useState<number | null>(null);
  const [busy, setBusy] = useState<Slot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<Partial<Record<Slot, PhotoResult>>>({});

  useEffect(
    () => () => {
      void classifierRef.current?.then((c) => c.close()).catch(() => undefined);
      classifierRef.current = null;
    },
    [],
  );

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

  async function onFile(slot: Slot, input: HTMLInputElement) {
    const file = input.files?.[0];
    // 選んだファイルへの参照を入力欄に残さない
    input.value = "";
    if (!file) return;
    setBusy(slot);
    setError(null);
    const canvas = document.createElement("canvas");
    try {
      const classifier = await getClassifier();
      const bitmap = await createImageBitmap(file);
      try {
        const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      } finally {
        bitmap.close();
      }
      const { categories, ms: classifyMs } = classifyTimed(classifier, canvas);
      const features = extractFeatures(canvas);
      setResults((r) => ({ ...r, [slot]: { categories, towel: judgeTowel(categories), classifyMs, features } }));
    } catch {
      setError("判定できませんでした。別の画像で試すか、ページを読み込み直してください。");
    } finally {
      wipe(canvas);
      setBusy(null);
    }
  }

  const compared: CompareResult | null =
    results.before && results.after ? compareFeatures(results.before.features, results.after.features) : null;

  return (
    <div>
      <ul className={styles.notice}>
        <li>この画面は開発用の試作です。本番には出しません。</li>
        <li>判定はこの端末の中だけで行い、画像は送信も保存もしません。</li>
        <li>結果はチェックの手助けで、入浴したことの証明にはなりません。精度は確かめている途中です。</li>
      </ul>
      <p className={styles.guide}>タオルなどの「物」だけを撮ってください。人や体は写さないでください。タオルの端や、畳んだ形が見えるように撮ると、判定しやすくなる場合があります（確かめている途中です）。</p>

      {(["before", "after"] as const).map((slot) => (
        <section key={slot} className={styles.slot} aria-busy={busy === slot}>
          <h2>{SLOT_LABEL[slot]}</h2>
          <div className={styles.actions}>
            <label className={`button-primary ${styles.file}`}>
              カメラで撮る
              <input
                type="file"
                accept="image/*"
                capture="environment"
                disabled={busy !== null}
                onChange={(e) => void onFile(slot, e.currentTarget)}
                data-testid={`${slot}-camera`}
              />
            </label>
            <label className={`button-primary ${styles.file} ${styles.secondary}`}>
              画像を選ぶ
              <input
                type="file"
                accept="image/*"
                disabled={busy !== null}
                onChange={(e) => void onFile(slot, e.currentTarget)}
                data-testid={`${slot}-file`}
              />
            </label>
          </div>
          {busy === slot && (
            <p role="status">{loadMs === null ? "判定の準備をしています（初回は約 20MB を読み込みます）…" : "判定しています…"}</p>
          )}
          {results[slot] && <PhotoResultView result={results[slot]} />}
        </section>
      ))}

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      {compared && (
        <section className={styles.slot} data-testid="compare-result">
          <h2>2 枚の比較（方式 C）</h2>
          <p className={styles.verdict}>
            {compared.verdict === "nearly-same"
              ? "ほぼ同じ写真の可能性があります（同じ写真の使い回し・連写など）"
              : "違う写真と判断しました"}
          </p>
          <dl className={styles.dl}>
            <dt>見た目のハッシュの違い</dt>
            <dd>
              {compared.hashDistance} / {compared.hashBits}
            </dd>
            <dt>色の分布の重なり</dt>
            <dd>{Math.round(compared.colorOverlap * 100)}%</dd>
          </dl>
        </section>
      )}

      {(results.before || results.after) && (
        <button type="button" className={`button-primary ${styles.secondary}`} onClick={() => setResults({})} disabled={busy !== null}>
          最初からやり直す
        </button>
      )}

      <p className={styles.meta}>
        モデル: EfficientNet-Lite0（int8・MediaPipe）。しきい値はすべて仮の値です。
        {loadMs !== null && <> 準備にかかった時間: {loadMs} ms</>}
      </p>
    </div>
  );
}

function PhotoResultView({ result }: { result: PhotoResult }) {
  return (
    <div data-testid="photo-result">
      <p className={styles.verdict}>
        {result.towel.verdict === "towel" ? "タオルらしい物が写っています" : "タオルとは判断できませんでした"}
      </p>
      <dl className={styles.dl}>
        <dt>タオルらしさ（近いものの合計）</dt>
        <dd>{Math.round(result.towel.towelScore * 100)}%</dd>
        <dt>判定にかかった時間</dt>
        <dd>{result.classifyMs} ms</dd>
      </dl>
      <ol className={styles.top}>
        {result.categories.slice(0, DISPLAY_TOP).map((c) => (
          <li key={c.categoryName}>
            {LABEL_JA[c.categoryName] ?? c.categoryName}（{Math.round(c.score * 100)}%）
          </li>
        ))}
      </ol>
    </div>
  );
}
