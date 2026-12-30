import { parsePlannedTime } from "./bath";

// 日付指定で予約する試作の範囲。アプリが開かれるたびに更新する。
export const REMINDER_WINDOW_DAYS = 28;
export const reminderCopy = {
  title: "おふろクエスト",
  body: "おふろの予定の時間です。入れそうなときに、どうぞ。",
};

export function localDay(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

export function reminderDates(plannedTime: string | null, now: Date, blockedDay: string | null): number[] {
  const time = plannedTime && parsePlannedTime(plannedTime);
  if (!time) return [];
  const [hour, minute] = time.split(":").map(Number);
  const result: number[] = [];
  for (let offset = 0; offset < REMINDER_WINDOW_DAYS; offset++) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, hour, minute);
    if (date > now && localDay(date) !== blockedDay) result.push(date.getTime());
  }
  return result;
}

// 配信済みかは OS に依存するため、予定が過ぎた日は再予約しない。
export function dayToBlock(now: Date, previousTimes: number[], previousBlocked: string | null): string | null {
  const today = localDay(now);
  return previousBlocked === today || previousTimes.some((time) => time <= now.getTime() && localDay(new Date(time)) === today)
    ? today : null;
}
