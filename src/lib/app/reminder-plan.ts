import { photoDay } from "../photo-check/attempts";
import { parsePlannedTime } from "./bath";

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

export function reminderDates(plannedTime: string | null, now: Date, blockedDay: string | null, bathedDay: string | null = null): number[] {
  const time = plannedTime && parsePlannedTime(plannedTime);
  if (!time) return [];
  const [hour, minute] = time.split(":").map(Number);
  const result: number[] = [];
  for (let offset = 0; offset < REMINDER_WINDOW_DAYS; offset++) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, hour, minute);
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
