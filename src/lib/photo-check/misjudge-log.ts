// 判定の間違いの報告（Issue #87・D-026）。試作 /lab/photo-check だけで使う。
// - 端末のブラウザ（localStorage）にだけ残し、端末の外には送らない
// - 残すのは「知らせた種類・判定結果・bath towel の確からしさ・モデル版・時刻」だけ。画像・縮小画像・特徴は残さない
// - 押すかどうかは任意。押さなくても先に進める

import type { ProfileStorage } from "./towel-profile";

/** localStorage のキー（DATA_HANDLING.md 2 章の表と一致させる） */
export const MISJUDGE_STORAGE_KEY = "ohuro_lab_misjudge_log";
/** 残す件数の上限【仮】（D-026）。超えたら古いものから消す */
export const MISJUDGE_MAX_ENTRIES = 200;
/** 判定に使ったモデルの版（lab/assets.json の id） */
export const CLASSIFIER_VERSION = "efficientnet-lite0-int8";

/** missed: タオルなのに通らなかった／false-pass: タオルではないのに通った */
export type MisjudgeKind = "missed" | "false-pass";
/** 判定結果（towel: 成功、not-sure: 失敗） */
export type MisjudgeVerdict = "towel" | "not-sure";

export type MisjudgeEntry = {
  kind: MisjudgeKind;
  verdict: MisjudgeVerdict;
  /** `bath towel` の確からしさ（0〜1、小数 3 桁） */
  bathTowelScore: number;
  model: string;
  /** 時刻（ISO 8601） */
  at: string;
};

const KEYS = "at,bathTowelScore,kind,model,verdict";

function isEntry(x: unknown): x is MisjudgeEntry {
  if (typeof x !== "object" || x === null) return false;
  const e = x as Record<string, unknown>;
  return (
    Object.keys(e).sort().join(",") === KEYS &&
    (e.kind === "missed" || e.kind === "false-pass") &&
    (e.verdict === "towel" || e.verdict === "not-sure") &&
    typeof e.bathTowelScore === "number" &&
    Number.isFinite(e.bathTowelScore) &&
    e.bathTowelScore >= 0 &&
    e.bathTowelScore <= 1 &&
    typeof e.model === "string" &&
    e.model.length <= 64 &&
    typeof e.at === "string" &&
    !Number.isNaN(Date.parse(e.at))
  );
}

/** 保存された記録を読む。形の正しいものだけを返す（壊れていれば空） */
export function loadMisjudgeLog(storage: ProfileStorage): MisjudgeEntry[] {
  try {
    const data: unknown = JSON.parse(storage.getItem(MISJUDGE_STORAGE_KEY) ?? "[]");
    return Array.isArray(data) ? data.filter(isEntry).slice(-MISJUDGE_MAX_ENTRIES) : [];
  } catch {
    return [];
  }
}

/** 1 件追加して保存し、新しい記録を返す。上限を超えたら古いものから消す */
export function addMisjudge(
  storage: ProfileStorage,
  input: { kind: MisjudgeKind; verdict: MisjudgeVerdict; bathTowelScore: number },
  now: Date = new Date(),
): MisjudgeEntry[] {
  const entry: MisjudgeEntry = {
    kind: input.kind,
    verdict: input.verdict,
    bathTowelScore: Math.round(Math.min(1, Math.max(0, input.bathTowelScore)) * 1000) / 1000,
    model: CLASSIFIER_VERSION,
    at: now.toISOString(),
  };
  if (!isEntry(entry)) throw new Error("記録の形が正しくありません");
  const next = [...loadMisjudgeLog(storage), entry].slice(-MISJUDGE_MAX_ENTRIES);
  storage.setItem(MISJUDGE_STORAGE_KEY, JSON.stringify(next));
  return next;
}

/** 記録を消す */
export function clearMisjudgeLog(storage: ProfileStorage): void {
  storage.removeItem(MISJUDGE_STORAGE_KEY);
}

/** 種類ごとの件数 */
export function countMisjudges(log: readonly MisjudgeEntry[]): Record<MisjudgeKind, number> {
  return {
    missed: log.filter((e) => e.kind === "missed").length,
    "false-pass": log.filter((e) => e.kind === "false-pass").length,
  };
}
