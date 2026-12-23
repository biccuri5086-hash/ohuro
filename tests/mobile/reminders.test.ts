import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { dayToBlock, localDay, reminderDates, REMINDER_WINDOW_DAYS } from "../../src/lib/app/reminder-plan";

describe("端末内の入浴予定通知", () => {
  const now = new Date(2026, 11, 23, 12);
  it("通知の許可・キャンセルは端末上で行い、プッシュ通知の登録をしない", () => {
    const source = readFileSync(new URL("../../mobile/src/shared/localReminders.ts", import.meta.url), "utf8");
    expect(source).toContain("Notifications.getPermissionsAsync()");
    expect(source).toContain("Notifications.requestPermissionsAsync()");
    expect(source).toContain("Notifications.cancelScheduledNotificationAsync");
    expect(source).toContain("Notifications.scheduleNotificationAsync");
    expect(source).not.toMatch(/getExpoPushTokenAsync|getDevicePushTokenAsync|\.insert\(|\.update\(/);
  });
  it("予定未設定の場合は予約を作らない", () => {
    expect(reminderDates(null, now, null)).toEqual([]);
    expect(reminderDates("invalid", now, null)).toEqual([]);
  });
  it("予定時刻に1日1回の予約を作る", () => {
    const dates = reminderDates("21:30", now, null).map((time) => new Date(time));
    expect(dates).toHaveLength(REMINDER_WINDOW_DAYS);
    expect(new Set(dates.map(localDay)).size).toBe(dates.length);
    expect(dates.every((date) => date.getHours() === 21 && date.getMinutes() === 30)).toBe(true);
  });
  it("予定を過ぎた日には再予約しない", () => {
    const blocked = dayToBlock(now, [new Date(2026, 11, 23, 9).getTime()], null);
    expect(blocked).toBe(localDay(now));
    expect(reminderDates("21:30", now, blocked).every((time) => localDay(new Date(time)) !== blocked)).toBe(true);
    expect(dayToBlock(new Date(2026, 11, 24, 12), [], blocked)).toBeNull();
    expect(reminderDates("09:00", now, null)[0]).toBe(new Date(2026, 11, 24, 9).getTime());
  });
});
