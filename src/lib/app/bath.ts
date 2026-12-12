// 入浴予定時刻・入浴開始の記録（Issue #119）の入力の検証と、遅延時間の計算・表示。
//  - 時刻（予定時刻と開始・完了の時刻）は DB（サーバー）で決める。ここでは端末の時計を使わない
//  - 遅延時間の定義は EXPERIMENT_PLAN.md「入浴開始遅延時間」（開始 − 予定。予定より前の開始は負の値）

/** 時間帯が分からない・不正なときに使う時間帯【仮】 */
export const DEFAULT_TIME_ZONE = "Asia/Tokyo";

/** 画面に出す入浴の記録の件数【仮】 */
export const BATH_HISTORY_LIMIT = 14;

/** "HH:MM"（24 時間）を検証して返す。不正なら null */
export function parsePlannedTime(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(raw.trim());
  return m ? `${m[1]}:${m[2]}` : null;
}

/** IANA の時間帯の名前として使えるか（例: Asia/Tokyo）。最終的な判定は DB でも行う */
export function isValidTimeZone(raw: unknown): raw is string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 64) return false;
  if (!/^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(raw)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: raw });
    return true;
  } catch {
    return false;
  }
}

/** 端末から送られた時間帯を検証し、使えなければ既定値にする */
export function normalizeTimeZone(raw: unknown): string {
  return isValidTimeZone(raw) ? raw : DEFAULT_TIME_ZONE;
}

function toMillis(value: string | Date): number {
  return value instanceof Date ? value.getTime() : Date.parse(value);
}

/**
 * 入浴開始遅延時間（分）= 開始 − 予定。予定がない・時刻が読めないときは null。
 * 1 分未満の端数は 0 に近い側へ切り捨てる（例: 59 秒の遅れは 0 分、61 秒は 1 分、−61 秒は −1 分）
 */
export function computeDelayMinutes(plannedAt: string | Date | null | undefined, startedAt: string | Date): number | null {
  if (plannedAt === null || plannedAt === undefined) return null;
  const planned = toMillis(plannedAt);
  const started = toMillis(startedAt);
  if (!Number.isFinite(planned) || !Number.isFinite(started)) return null;
  const minutes = Math.trunc((started - planned) / 60000);
  return minutes === 0 ? 0 : minutes; // -0 を 0 にそろえる
}

/** 遅延時間の表示。責める言い方にしない（「遅刻」などの語を使わない） */
export function formatDelay(minutes: number | null): string {
  if (minutes === null) return "予定なし";
  if (minutes === 0) return "予定どおり";
  return minutes > 0 ? `予定から ${minutes} 分後` : `予定の ${-minutes} 分前`;
}

/** DB の time 型（"21:30:00"）を画面用の "21:30" にする */
export function formatPlannedTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const m = /^(\d{2}):(\d{2})/.exec(value);
  return m ? `${m[1]}:${m[2]}` : null;
}

/** 記録の時刻を、記録した時間帯での "M/D HH:MM" にする */
export function formatRecordTime(value: string | Date | null | undefined, timeZone: string): string | null {
  if (value === null || value === undefined) return null;
  const ms = toMillis(value);
  if (!Number.isFinite(ms)) return null;
  const parts = new Intl.DateTimeFormat("ja-JP", {
    timeZone: normalizeTimeZone(timeZone),
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("month")}/${get("day")} ${get("hour")}:${get("minute")}`;
}

/** 完了を記録していない入浴を「入浴中」とみなす長さ【仮】。これより前の開始には完了ボタンを出さない（画面の表示だけに使う。完了できるかは DB が決める） */
export const OPEN_RECORD_HOURS = 6;

export type BathRecordSummary = { id: number | string; started_at: string; finished_at: string | null };

/** 最新の記録が「入浴中」（未完了で、開始から OPEN_RECORD_HOURS 以内）ならその記録を返す。records は開始の新しい順 */
export function findOpenRecord<T extends BathRecordSummary>(records: readonly T[], nowMs: number): T | null {
  const latest = records[0];
  if (!latest || latest.finished_at !== null) return null;
  const started = Date.parse(latest.started_at);
  if (!Number.isFinite(started)) return null;
  return nowMs - started < OPEN_RECORD_HOURS * 3600 * 1000 ? latest : null;
}
