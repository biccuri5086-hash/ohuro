// タオルの写真の判定の回数（1 日 3 回まで【仮】。D-231-1）の数え方（Issue #136）。画面・保存先に依存しない。
// 【仮】回数を端末とサーバーのどちらで数えるかは未決定（D-263-3 の保留）。いまは端末で数える。
//   端末の時計を使い、アプリを消すと数え直しになる。回数を本当に守る必要があるなら、サーバー側で数える形に替える。
// 残すのは「日付」と「回数」だけ。写真・画素・判定の点数は残さない。

/** 1 日に判定できる回数【仮】（D-231-1） */
export const PHOTO_MAX_ATTEMPTS_PER_DAY = 3;
/** 1 日の区切り（日本時間の時）【仮】（D-263-3。DB の public.bath_day と同じ） */
export const PHOTO_DAY_START_HOUR = 4;
const JST_OFFSET_HOURS = 9;

export type PhotoAttempts = { day: string; count: number };

/** その時刻が属する「1 日」の日付（日本時間の朝 4 時区切り。端末の時間帯は使わない） */
export function photoDay(nowMs: number): string {
  return new Date(nowMs + (JST_OFFSET_HOURS - PHOTO_DAY_START_HOUR) * 3_600_000).toISOString().slice(0, 10);
}

/** 保存した文字列（"2026-12-27:2"）を読む。別の日・壊れた値は 0 回として扱う */
export function parseAttempts(raw: string | null, day: string): PhotoAttempts {
  const m = /^(\d{4}-\d{2}-\d{2}):(\d{1,3})$/.exec(raw ?? "");
  return m && m[1] === day ? { day, count: Number(m[2]) } : { day, count: 0 };
}

export function serializeAttempts(a: PhotoAttempts): string {
  return `${a.day}:${a.count}`;
}

/** 判定が終わった（通った・通らなかった）ときに 1 回増やす。判定できなかったときは呼ばない */
export function addAttempt(a: PhotoAttempts): PhotoAttempts {
  return { day: a.day, count: a.count + 1 };
}

export function attemptsLeft(a: PhotoAttempts): number {
  return Math.max(0, PHOTO_MAX_ATTEMPTS_PER_DAY - a.count);
}
