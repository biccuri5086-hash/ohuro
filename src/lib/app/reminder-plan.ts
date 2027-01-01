import { photoDay } from "../photo-check/attempts";
import { isValidTimeZone, parsePlannedTime } from "./bath";

// 入浴日（public.bath_day と同じ、日本時間の朝 4 時区切り【仮】）。
export const bathDay = photoDay;

// 日付指定で予約する試作の範囲。アプリが開かれるたびに更新する。
export const REMINDER_WINDOW_DAYS = 28;
// 文言は【仮】。お湯わらしが誘う向き（D-213-5 の 6）で、待たせている・急ぐと感じる言い方はしない。
export const reminderCopy = {
  title: "おふろクエスト",
  body: "いっしょにおふろ入ろう。入れそうなときで大丈夫だよ。",
};

export function localDay(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

/** その時刻の、時間帯 timeZone での壁時計の時刻を「UTC とみなした」ミリ秒にする */
function wallClock(ms: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  }).formatToParts(new Date(ms));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"));
}

// DB の `(日付 + 時刻) at time zone 時間帯`（record_bath_start）と同じ時刻にする。夏時間で無い・2 回ある時刻の選び方も PostgreSQL に合わせる
// （切り替えの前後どちらか一方だけが正しければそれ、どちらとも言えなければ後の時刻）。
function zonedTime(wall: number, timeZone: string): number {
  const offset = (ms: number) => wallClock(ms, timeZone) - ms;
  const before = offset(wall - 86_400_000);
  const after = offset(wall + 86_400_000);
  const early = wall - before;
  const late = wall - after;
  const earlyValid = offset(early) === before;
  if (earlyValid !== (offset(late) === after)) return earlyValid ? early : late;
  return Math.max(early, late);
}

// timeZone は bath_plans.time_zone。省略は端末の現地時刻。使えない名前のときは予約しない（DB も別の時間帯に置き換えない）。
export function reminderDates(
  plannedTime: string | null, now: Date, blockedDay: string | null, bathedDay: string | null = null, timeZone?: string,
): number[] {
  const time = plannedTime && parsePlannedTime(plannedTime);
  if (!time || (timeZone !== undefined && !isValidTimeZone(timeZone))) return [];
  const [hour, minute] = time.split(":").map(Number);
  const result: number[] = [];
  const today = timeZone === undefined ? 0 : wallClock(now.getTime(), timeZone);
  for (let offset = 0; offset < REMINDER_WINDOW_DAYS; offset++) {
    let date: Date;
    if (timeZone === undefined) {
      date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, hour, minute);
    } else {
      const day = new Date(today);
      date = new Date(zonedTime(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() + offset, hour, minute), timeZone));
    }
    if (date > now && localDay(date) !== blockedDay && bathDay(date.getTime()) !== bathedDay) result.push(date.getTime());
  }
  return result;
}

// 配信済みかは OS に依存するため、予定が過ぎた日は再予約しない。
export function dayToBlock(now: Date, previousTimes: number[], previousBlocked: string | null): string | null {
  const today = localDay(now);
  return previousBlocked === today || previousTimes.some((time) => time <= now.getTime() && localDay(new Date(time)) === today)
    ? today : null;
}
