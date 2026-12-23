"use client";

// 写真チェックの試作（Issue #38・G1-2。方式 A＋C）。開発用で、本番では開けない（src/proxy.ts）。
// - 画像は端末の中だけで判定し、送信・保存しない。判定が終わったら画像への参照を捨て、canvas を消す
// - 画像から作った「特徴」（ハッシュと色の分布）だけを、2 枚目との比較のために画面の状態として持つ
// - 結果は「チェックの手助け」であり、入浴の証明ではない（PHOTO-8）
// - 判定の間違いの報告（Issue #87・D-026）は、判定結果と確からしさだけを端末に残す（画像・特徴は残さない。保存は misjudge-log.ts だけが行う）
// - 自分のタオルの登録（Issue #86・D-026）では、画像から作った特徴の数値だけを端末に残す（画像は残さない。保存は towel-profile.ts だけが行う）

import { useEffect, useRef, useState } from "react";
import type { ImageClassifier, ImageEmbedder } from "@mediapipe/tasks-vision";
import { colorHistogram, compareFeatures, differenceHash, type CompareResult, type PhotoFeatures } from "@/lib/photo-check/compare";
import styles from "./PhotoCheck.module.css";
import { DISPLAY_TOP, EMBEDDER_ID, judgeTowel, LAB_ASSETS, LABEL_JA, MAX_SIDE, summarizeCategories, type Category, type TowelJudgement } from "@/lib/photo-check/config";
import {
  addMisjudge,
  clearMisjudgeLog,
  countMisjudges,
  loadMisjudgeLog,
  MISJUDGE_MAX_ENTRIES,
  type MisjudgeEntry,
  type MisjudgeKind,
} from "@/lib/photo-check/misjudge-log";
import {
  addToProfile,
  browserProfileStorage as storage,
  clearProfile,
  loadProfile,
  matchProfile,
  PROFILE_MAX_ITEMS,
  type ProfileMatch,
  type TowelProfile,
} from "@/lib/photo-check/towel-profile";

type Slot = "before" | "after";

type PhotoResult = {
  categories: Category[];
  /** `bath towel` の確からしさ（上位の候補に入らなくても実際の値） */
  bathTowelScore: number;
  towel: TowelJudgement;
  classifyMs: number;
  features: PhotoFeatures;
  /** 自分のタオルを登録しているときだけ: 登録したタオルとの近さと、比較にかかった時間（準備の時間を含まない） */
  profile?: ProfileMatch & { ms: number };
  /** 判定の間違いを知らせた（この結果について 1 回だけ） */
  reported?: boolean;
};

/** 画面に出す判定結果（今の判定か、登録したタオルに近ければ「タオル」） */
function finalVerdict(result: PhotoResult): "towel" | "not-sure" {
  return result.towel.verdict === "towel" || result.profile?.matched === true ? "towel" : "not-sure";
}

const SLOT_LABEL: Record<Slot, string> = { before: "1 枚目（入浴前のつもり）", after: "2 枚目（入浴後のつもり）" };

/** canvas の中身を消し、大きさを 0 にする（画素を残さない） */
export function wipe(canvas: HTMLCanvasElement) {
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
export async function createClassifier(): Promise<{ classifier: ImageClassifier; ms: number }> {
  const t0 = performance.now();
  const { FilesetResolver, ImageClassifier } = await import("@mediapipe/tasks-vision");
  const fileset = await FilesetResolver.forVisionTasks(LAB_ASSETS.wasmBase);
  const classifier = await ImageClassifier.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: LAB_ASSETS.model, delegate: "CPU" },
    runningMode: "IMAGE",
    // 全ラベルを受け取る（判定には上位 CLASSIFY_MAX_RESULTS 件だけを使う。bath towel の実際の値を記録するため。#87）
    maxResults: -1,
  });
  return { classifier, ms: Math.round(performance.now() - t0) };
}

/** 特徴を出す部品を作る（登録したときと、登録があるときの判定でだけ読む） */
async function createEmbedder(): Promise<ImageEmbedder> {
  const { FilesetResolver, ImageEmbedder } = await import("@mediapipe/tasks-vision");
  const fileset = await FilesetResolver.forVisionTasks(LAB_ASSETS.wasmBase);
  return ImageEmbedder.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: LAB_ASSETS.embedder, delegate: "CPU" },
    runningMode: "IMAGE",
    l2Normalize: true,
  });
}

/** 画像の特徴（数値の並び）を出す */
function embed(embedder: ImageEmbedder, canvas: HTMLCanvasElement): number[] {
  const e = embedder.embed(canvas).embeddings[0]?.floatEmbedding;
  if (!e || e.length === 0) throw new Error("特徴を出せませんでした");
  return Array.from(e);
}

/** 登録したタオルと比べて、近さと、かかった時間（準備の時間を含まない。特徴の抽出と照合）を返す */
function matchTimed(embedder: ImageEmbedder, canvas: HTMLCanvasElement, profile: TowelProfile): ProfileMatch & { ms: number } {
  const t0 = performance.now();
  const m = matchProfile(profile, embed(embedder, canvas));
  return { ...m, ms: Math.round(performance.now() - t0) };
}

/** 選んだ画像を MAX_SIDE 以下に縮めて canvas に描く */
export async function drawToCanvas(file: File, canvas: HTMLCanvasElement) {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }
}

/** 判定して、上位の候補と、かかった時間（準備の時間を含まない）を返す */
export function classifyTimed(classifier: ImageClassifier, canvas: HTMLCanvasElement): { categories: Category[]; ms: number } {
  const t0 = performance.now();
  const res = classifier.classify(canvas);
  const ms = Math.round(performance.now() - t0);
  const categories = (res.classifications[0]?.categories ?? []).map((c) => ({ categoryName: c.categoryName, score: c.score }));
  return { categories, ms };
}

export default function PhotoCheck() {
  const classifierRef = useRef<Promise<ImageClassifier> | null>(null);
  const embedderRef = useRef<Promise<ImageEmbedder> | null>(null);
  const [profile, setProfile] = useState<TowelProfile | null>(null);
  const [registering, setRegistering] = useState(false);
  const [misjudgeLog, setMisjudgeLog] = useState<MisjudgeEntry[]>([]);
  const [loadMs, setLoadMs] = useState<number | null>(null);
  const [busy, setBusy] = useState<Slot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<Partial<Record<Slot, PhotoResult>>>({});

  useEffect(
    () => () => {
      void classifierRef.current?.then((c) => c.close()).catch(() => undefined);
      classifierRef.current = null;
      void embedderRef.current?.then((e) => e.close()).catch(() => undefined);
      embedderRef.current = null;
    },
    [],
  );

  // 登録済みの特徴を読む（読むだけ。登録がなければ何も書かない）
  useEffect(() => {
    const s = storage();
    if (!s) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 端末に残した登録を、画面を開いたときに 1 回だけ読む
    setProfile(loadProfile(s, EMBEDDER_ID));
    setMisjudgeLog(loadMisjudgeLog(s));
  }, []);

  function getEmbedder() {
    if (!embedderRef.current) {
      embedderRef.current = createEmbedder();
      embedderRef.current.catch(() => {
        embedderRef.current = null;
      });
    }
    return embedderRef.current;
  }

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
      await drawToCanvas(file, canvas);
      const { categories: all, ms: classifyMs } = classifyTimed(classifier, canvas);
      const { categories, bathTowelScore } = summarizeCategories(all);
      const features = extractFeatures(canvas);
      const match = profile ? matchTimed(await getEmbedder(), canvas, profile) : undefined;
      setResults((r) => ({ ...r, [slot]: { categories, bathTowelScore, towel: judgeTowel(categories), classifyMs, features, profile: match } }));
    } catch {
      setError("判定できませんでした。別の画像で試すか、ページを読み込み直してください。");
    } finally {
      wipe(canvas);
      setBusy(null);
    }
  }

  async function onRegister(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    const s = storage();
    if (!s) {
      setError("この端末では登録を残せません（ブラウザの設定で保存が止められています）。");
      return;
    }
    setRegistering(true);
    setError(null);
    const canvas = document.createElement("canvas");
    try {
      const embedder = await getEmbedder();
      await drawToCanvas(file, canvas);
      setProfile(addToProfile(s, EMBEDDER_ID, embed(embedder, canvas)));
    } catch {
      setError("登録できませんでした。別の画像で試すか、ページを読み込み直してください。");
    } finally {
      wipe(canvas);
      setRegistering(false);
    }
  }

  function onClearProfile() {
    const s = storage();
    if (s) clearProfile(s);
    setProfile(null);
  }

  function onReport(slot: Slot) {
    const r = results[slot];
    const s = storage();
    if (!r || r.reported) return;
    if (!s) {
      setError("この端末では記録を残せません（ブラウザの設定で保存が止められています）。");
      return;
    }
    const verdict = finalVerdict(r);
    const kind: MisjudgeKind = verdict === "towel" ? "false-pass" : "missed";
    try {
      setMisjudgeLog(addMisjudge(s, { kind, verdict, bathTowelScore: r.bathTowelScore }));
    } catch {
      // 保存できなかったとき（容量の上限など）は、未報告のまま残して知らせる
      setError("記録を残せませんでした（この端末の保存できる量が足りない可能性があります）。");
      return;
    }
    setError(null);
    setResults((prev) => ({ ...prev, [slot]: { ...r, reported: true } }));
  }

  function onClearMisjudgeLog() {
    const s = storage();
    if (s) clearMisjudgeLog(s);
    setMisjudgeLog([]);
  }

  const working = busy !== null || registering;
  const misjudgeCounts = countMisjudges(misjudgeLog);

  const compared: CompareResult | null =
    results.before && results.after ? compareFeatures(results.before.features, results.after.features) : null;

  return (
    <div>
      <ul className={styles.notice}>
        <li>この画面は開発用の試作です。本番には出しません。</li>
        <li>判定はこの端末の中だけで行い、画像は送信も保存もしません。</li>
        <li>結果はチェックの手助けで、入浴したことの証明にはなりません。精度は確かめている途中です。</li>
      </ul>
      <section className={styles.slot} aria-busy={registering} data-testid="profile-section">
        <h2>自分のタオルを登録（試し）</h2>
        <p className={styles.guide}>
          いつも使うタオルを撮ると、そのタオルに近いかどうかも判定に使います（{PROFILE_MAX_ITEMS} 回まで。効果は確かめている途中です）。
          この端末には、画像から作った数値だけを残し、画像は残しません。数値も外には送りません。
        </p>
        <div className={styles.actions}>
          <label className={`button-primary ${styles.file}`}>
            タオルを撮って登録
            <input
              type="file"
              accept="image/*"
              capture="environment"
              disabled={working}
              onChange={(e) => void onRegister(e.currentTarget)}
              data-testid="profile-camera"
            />
          </label>
          <label className={`button-primary ${styles.file} ${styles.secondary}`}>
            画像を選んで登録
            <input type="file" accept="image/*" disabled={working} onChange={(e) => void onRegister(e.currentTarget)} data-testid="profile-file" />
          </label>
        </div>
        {registering && <p role="status">登録しています（初回は約 4MB を読み込みます）…</p>}
        <p data-testid="profile-count">
          {profile ? `登録済み: ${profile.items.length} 回（${PROFILE_MAX_ITEMS} 回まで。超えると古いものから消えます）` : "まだ登録していません"}
        </p>
        {profile && (
          <button type="button" className={`button-primary ${styles.secondary}`} onClick={onClearProfile} disabled={working} data-testid="profile-clear">
            登録を消す
          </button>
        )}
      </section>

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
                disabled={working}
                onChange={(e) => void onFile(slot, e.currentTarget)}
                data-testid={`${slot}-camera`}
              />
            </label>
            <label className={`button-primary ${styles.file} ${styles.secondary}`}>
              画像を選ぶ
              <input
                type="file"
                accept="image/*"
                disabled={working}
                onChange={(e) => void onFile(slot, e.currentTarget)}
                data-testid={`${slot}-file`}
              />
            </label>
          </div>
          {busy === slot && (
            <p role="status">{loadMs === null ? "判定の準備をしています（初回は約 20MB を読み込みます）…" : "判定しています…"}</p>
          )}
          {results[slot] && <PhotoResultView result={results[slot]} onReport={() => onReport(slot)} />}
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
        <button type="button" className={`button-primary ${styles.secondary}`} onClick={() => setResults({})} disabled={working}>
          最初からやり直す
        </button>
      )}

      {misjudgeLog.length > 0 && (
        <section className={styles.slot} data-testid="misjudge-log">
          <h2>判定の間違いの記録（この端末だけ）</h2>
          <dl className={styles.dl}>
            <dt>タオルなのに通らなかった</dt>
            <dd data-testid="misjudge-missed">{misjudgeCounts.missed} 回</dd>
            <dt>タオルではないのに通った</dt>
            <dd data-testid="misjudge-false-pass">{misjudgeCounts["false-pass"]} 回</dd>
          </dl>
          <p className={styles.meta}>
            記録するのは、知らせた種類・判定結果・タオルらしさの数値・モデルの版・時刻だけです（{MISJUDGE_MAX_ENTRIES} 件まで）。画像は残さず、外にも送りません。
          </p>
          <button type="button" className={`button-primary ${styles.secondary}`} onClick={onClearMisjudgeLog} disabled={working} data-testid="misjudge-clear">
            記録を消す
          </button>
        </section>
      )}

      <p className={styles.meta}>
        モデル: EfficientNet-Lite0（int8・MediaPipe）。登録したタオルとの比較は MobileNetV3-Small（MediaPipe）。しきい値はすべて仮の値です。
        {loadMs !== null && <> 準備にかかった時間: {loadMs} ms</>}
      </p>
    </div>
  );
}

function PhotoResultView({ result, onReport }: { result: PhotoResult; onReport: () => void }) {
  const towel = finalVerdict(result) === "towel";
  return (
    <div data-testid="photo-result">
      <p className={styles.verdict}>
        {towel
          ? result.towel.verdict === "towel"
            ? "タオルらしい物が写っています"
            : "登録したタオルに近い物が写っています"
          : "タオルとは判断できませんでした"}
      </p>
      <dl className={styles.dl}>
        <dt>タオルらしさ（近いものの合計）</dt>
        <dd>{Math.round(result.towel.towelScore * 100)}%</dd>
        {result.profile && (
          <>
            <dt>登録したタオルとの近さ</dt>
            <dd data-testid="profile-similarity">{Math.round(Math.max(0, result.profile.similarity) * 100)}%</dd>
            <dt>登録したタオルとの比較にかかった時間</dt>
            <dd data-testid="profile-ms">{result.profile.ms} ms</dd>
          </>
        )}
        <dt>{result.profile ? "判定にかかった時間（比較を除く）" : "判定にかかった時間"}</dt>
        <dd>{result.classifyMs} ms</dd>
      </dl>
      <ol className={styles.top}>
        {result.categories.slice(0, DISPLAY_TOP).map((c) => (
          <li key={c.categoryName}>
            {LABEL_JA[c.categoryName] ?? c.categoryName}（{Math.round(c.score * 100)}%）
          </li>
        ))}
      </ol>
      {result.reported ? (
        <p role="status" data-testid="misjudge-thanks">
          知らせてくれてありがとうございます。この端末にだけ記録しました。
        </p>
      ) : (
        <button type="button" className={`button-primary ${styles.secondary}`} onClick={onReport} data-testid="misjudge-report">
          {towel ? "タオルではないのに通った" : "タオルなのに通らなかった"}
        </button>
      )}
    </div>
  );
}
