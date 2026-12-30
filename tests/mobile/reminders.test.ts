import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { dayToBlock, localDay, reminderDates, REMINDER_WINDOW_DAYS, reminderCopy } from "../../src/lib/app/reminder-plan";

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

import { reconcileReminders, type ReminderPreferences } from "../../src/lib/app/reminder-reconcile";

describe("端末通知の同期と停止", () => {
  const now = new Date(2026, 11, 23, 12);
  function operations() {
    return {
      readPreferences: vi.fn(async () => ({ userId: "u1", dates: [new Date(2026, 11, 23, 21).getTime()], blockedDay: null })),
      storePreferences: vi.fn(async () => {}),
      cancel: vi.fn(async () => {}),
      permission: vi.fn(async () => true),
      readPlan: vi.fn(async (): Promise<string | null> => "21:30"),
      schedule: vi.fn(async () => {}),
      now: () => now,
    };
  }
  it("同一利用者の読み込み失敗では予約を保持する", async () => {
    const ops = operations();
    ops.readPlan.mockRejectedValueOnce(new Error("offline"));
    expect(await reconcileReminders(ops, { userId: "u1" })).toBe("unavailable");
    expect(ops.cancel).not.toHaveBeenCalled();
    expect(ops.storePreferences).not.toHaveBeenCalled();
  });
  it("オフ・ログアウト・許可拒否は通信前に予約を止める", async () => {
    for (const request of [{ userId: "u1", enabled: false }, { userId: null }]) {
      const ops = operations();
      expect(await reconcileReminders(ops, request)).toBe("off");
      expect(ops.cancel).toHaveBeenCalled();
      expect(ops.readPlan).not.toHaveBeenCalled();
    }
    const ops = operations();
    ops.permission.mockResolvedValueOnce(false);
    expect(await reconcileReminders(ops, { userId: "u1" })).toBe("denied");
    expect(ops.cancel).toHaveBeenCalled();
    expect(ops.readPlan).not.toHaveBeenCalled();
  });
  it("確定済みの予定削除は再読込に依存せず停止する", async () => {
    const ops = operations();
    ops.readPlan.mockRejectedValueOnce(new Error("offline"));
    expect(await reconcileReminders(ops, { userId: "u1", confirmedPlan: null })).toBe("no-plan");
    expect(ops.cancel).toHaveBeenCalled();
    expect(ops.readPlan).not.toHaveBeenCalled();
  });
  it("別の利用者に以前の予約を引き継がない", async () => {
    const ops = operations();
    ops.readPlan.mockRejectedValueOnce(new Error("offline"));
    expect(await reconcileReminders(ops, { userId: "u2", enabled: true })).toBe("unavailable");
    expect(ops.cancel).toHaveBeenCalled();
    expect(ops.storePreferences).toHaveBeenCalledWith({ userId: "u2", dates: [], blockedDay: null });
  });
  it("予定変更・入浴完了・再起動・ログアウト後の予約を端末の日ごとに確認する", async () => {
    const pending = new Set<number>();
    let saved: ReminderPreferences = { userId: null, dates: [], blockedDay: null };
    const ops = {
      ...operations(),
      readPreferences: async () => saved,
      storePreferences: async (next: ReminderPreferences) => { saved = next; },
      cancel: async () => { pending.clear(); },
      schedule: async (date: number) => { pending.add(date); },
    };
    const user = { userId: "u1" };
    await reconcileReminders(ops, { ...user, enabled: true, confirmedPlan: "19:00" });
    expect([...pending]).toEqual(reminderDates("19:00", now, null));
    await reconcileReminders(ops, { ...user, confirmedPlan: "21:30" });
    expect([...pending]).toEqual(reminderDates("21:30", now, null));

    const today = localDay(now);
    await reconcileReminders(ops, { ...user, completedDay: today });
    expect([...pending]).toEqual(reminderDates("21:30", now, today));
    await reconcileReminders(ops, user);
    expect([...pending]).toEqual(reminderDates("21:30", now, today));
    await reconcileReminders(ops, { ...user, confirmedPlan: null });
    expect(pending.size).toBe(0);
    await reconcileReminders(ops, { ...user, confirmedPlan: "20:15" });
    expect([...pending]).toEqual(reminderDates("20:15", now, today));
    await reconcileReminders(ops, { userId: null });
    expect(pending.size).toBe(0);
    expect(await reconcileReminders(ops, user)).toBe("off");
    expect(pending.size).toBe(0);
  });
  it("設定とログアウトは端末通知の停止に接続し、文言を責めない", () => {
    const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
    const settings = read("mobile/src/screens/SettingsScreen.tsx");
    const app = read("mobile/App.tsx");
    const profile = read("mobile/src/screens/ProfileScreen.tsx");
    expect(settings).toContain("試作画面");
    expect(settings).toContain("通知をオンにする");
    expect(settings).toContain("通知をオフにする");
    expect(settings).toContain('label="ログアウト" disabled={status === null || loggingOut}');
    expect(settings).toContain("if (logoutInFlight.current) return;");
    expect(app).toMatch(/await refreshReminders\(false\);\s*await supabase\?\.auth\.signOut/);
    expect(profile).toMatch(/await beforeLogout\?\.\(\);\s*await supabase.auth.signOut/);
    expect(reminderCopy.body).not.toMatch(/今すぐ|必ず|入らないと|罰|失う/);
    expect(JSON.parse(read("mobile/app.json")).expo.plugins).toContainEqual(["expo-notifications", { enableRemoteNotifications: false }]);
  });
});
