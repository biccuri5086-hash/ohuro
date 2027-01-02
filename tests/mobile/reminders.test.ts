import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { photoDay } from "../../src/lib/photo-check/attempts";
import { dayToBlock, localDay, reminderDates, REMINDER_WINDOW_DAYS, reminderCopy } from "../../src/lib/app/reminder-plan";

// 入浴日は日本時間で数えるため、端末の時間帯を日本にそろえる。
vi.stubEnv("TZ", "Asia/Tokyo");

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

import { createLatestOnly, createReminderQueue, REMINDER_PLAN_TIMEOUT_MS } from "../../src/lib/app/reminder-queue";
import { reconcileReminders, type ReminderPreferences } from "../../src/lib/app/reminder-reconcile";

describe("端末通知の同期と停止", () => {
  const now = new Date(2026, 11, 23, 12);
  function operations() {
    return {
      readPreferences: vi.fn(async () => ({ userId: "u1", dates: [new Date(2026, 11, 23, 21).getTime()], blockedDay: null })),
      storePreferences: vi.fn(async () => {}),
      cancel: vi.fn(async () => {}),
      permission: vi.fn(async () => true),
      readPlan: vi.fn(async (): Promise<{ time: string; timeZone: string } | null> => ({ time: "21:30", timeZone: "Asia/Tokyo" })),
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
    for (const request of [{ userId: "u1", enabled: false }, { userId: null, signedOut: true }]) {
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
    const bathDate = photoDay(now.getTime());
    await reconcileReminders(ops, { ...user, bathDate });
    const remaining = reminderDates("21:30", now, null, bathDate);
    expect(remaining).toHaveLength(REMINDER_WINDOW_DAYS - 1);
    expect([...pending]).toEqual(remaining);
    await reconcileReminders(ops, user);
    expect([...pending]).toEqual(remaining);
    await reconcileReminders(ops, { ...user, confirmedPlan: null });
    expect(pending.size).toBe(0);
    await reconcileReminders(ops, { ...user, confirmedPlan: "20:15" });
    expect([...pending]).toEqual(reminderDates("20:15", now, today, bathDate));
    await reconcileReminders(ops, { userId: null, signedOut: true });
    expect(pending.size).toBe(0);
    expect(await reconcileReminders(ops, user)).toBe("off");
    expect(pending.size).toBe(0);
  });
  describe("入浴を始めた入浴日（日本時間の朝 4 時区切り）には通知しない", () => {
    const at = (iso: string) => Date.parse(iso);
    function device(current: string) {
      const pending = new Set<number>();
      let saved: ReminderPreferences = { userId: null, dates: [], blockedDay: null };
      const ops = {
        ...operations(),
        readPreferences: async () => saved,
        storePreferences: async (next: ReminderPreferences) => { saved = next; },
        cancel: async () => { pending.clear(); },
        schedule: async (date: number) => { pending.add(date); },
        now: () => new Date(at(current)),
      };
      const bathDays = () => [...pending].map(photoDay);
      return { ops, pending, bathDays };
    }
    const user = { userId: "u1" };

    it("予定時刻より前に入浴を始めたら、その日の分を取り消し、翌日以降は残す", async () => {
      const { ops, bathDays } = device("2026-12-23T20:00:00+09:00");
      await reconcileReminders(ops, { ...user, enabled: true, confirmedPlan: "21:30" });
      await reconcileReminders(ops, { ...user, bathDate: "2026-12-23" });
      expect(bathDays()).not.toContain("2026-12-23");
      expect(bathDays().length).toBeGreaterThan(0);
      // 再起動の同期でも復活しない
      await reconcileReminders(ops, user);
      expect(bathDays()).not.toContain("2026-12-23");
    });

    it("日付をまたぐ予定（0:30）も、同じ入浴日に始めていれば通知しない", async () => {
      const { ops, bathDays } = device("2026-12-23T23:00:00+09:00");
      await reconcileReminders(ops, { ...user, enabled: true, confirmedPlan: "00:30" });
      await reconcileReminders(ops, { ...user, bathDate: "2026-12-23" });
      expect(bathDays()).not.toContain("2026-12-23");
      expect(bathDays()).toContain("2026-12-24");
    });

    it("予定を読み直せなくても、翌日以降の予約は残す", async () => {
      const { ops, pending, bathDays } = device("2026-12-23T20:00:00+09:00");
      await reconcileReminders(ops, { ...user, enabled: true, confirmedPlan: "21:30" });
      const before = pending.size;
      ops.readPlan.mockRejectedValueOnce(new Error("offline"));
      expect(await reconcileReminders(ops, { ...user, bathDate: "2026-12-23" })).toBe("unavailable");
      expect(pending.size).toBe(before - 1);
      expect(bathDays()).not.toContain("2026-12-23");
    });

    it("通知がオフの間に入浴を始め、後からオンにしても、その日は通知しない", async () => {
      const { ops, pending, bathDays } = device("2026-12-23T20:00:00+09:00");
      await reconcileReminders(ops, { ...user, bathDate: "2026-12-23" });
      expect(pending.size).toBe(0);
      await reconcileReminders(ops, { ...user, enabled: true, confirmedPlan: "21:30" });
      expect(bathDays()).not.toContain("2026-12-23");
      expect(pending.size).toBeGreaterThan(0);
    });

    it("おふろの画面が読んだ今日の記録を、通知の停止につなぐ", () => {
      const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
      expect(read("mobile/src/screens/BathScreen.tsx")).toContain("if (bathedToday) void onBathRecorded?.(today);");
      expect(read("mobile/App.tsx")).toContain("onBathRecorded={onBathRecorded}");
    });
  });

  // 予約と保存内容を持つ端末
  function statefulDevice(current: string) {
    const pending = new Set<number>();
    let saved: ReminderPreferences = { userId: null, dates: [], blockedDay: null };
    let clock = Date.parse(current);
    const ops = {
      ...operations(),
      readPreferences: async () => saved,
      storePreferences: async (next: ReminderPreferences) => { saved = next; },
      cancel: async () => { pending.clear(); },
      schedule: vi.fn(async (date: number) => { pending.add(date); }),
      now: () => new Date(clock),
    };
    return { ops, pending, saved: () => saved, setNow: (next: string) => { clock = Date.parse(next); } };
  }
  const iso = (time: number) => new Date(time).toISOString();

  describe("session が未確定のとき（圏外でトークンが切れたままの起動など）", () => {
    it("予約も通知オンの設定も変えない", async () => {
      const { ops, pending, saved } = statefulDevice("2026-12-23T12:00:00+09:00");
      await reconcileReminders(ops, { userId: "u1", enabled: true });
      const before = [...pending];
      const preferences = saved();
      expect(await reconcileReminders(ops, { userId: null })).toBe("unavailable");
      expect([...pending]).toEqual(before);
      expect(saved()).toEqual(preferences);
    });

    it("その後に別の利用者がログインしたら、前の利用者の予約を取り消す", async () => {
      const { ops, pending, saved } = statefulDevice("2026-12-23T12:00:00+09:00");
      await reconcileReminders(ops, { userId: "u1", enabled: true });
      await reconcileReminders(ops, { userId: null });
      expect(await reconcileReminders(ops, { userId: "u2" })).toBe("off");
      expect(pending.size).toBe(0);
      expect(saved()).toMatchObject({ userId: null, dates: [] });
    });

    it("取り消しは auth の SIGNED_OUT につなぐ", () => {
      const app = readFileSync(new URL("../../mobile/App.tsx", import.meta.url), "utf8");
      expect(app).toMatch(/if \(event === "SIGNED_OUT"\) void updateReminders\(supabase, null, undefined, undefined, undefined, true\);/);
    });
  });

  describe("予定は bath_plans の時間帯で予約する（DB の planned_at と同じ解釈）", () => {
    async function first(current: string, time: string, timeZone: string) {
      const { ops, pending } = statefulDevice(current);
      ops.readPlan.mockResolvedValue({ time, timeZone });
      expect(await reconcileReminders(ops, { userId: "u1", enabled: true })).toBe("scheduled");
      return [...pending];
    }

    it("端末（日本）と予定の時間帯が違っても、予定の時間帯の時刻にする", async () => {
      const dates = await first("2026-12-23T12:00:00+09:00", "21:30", "America/Los_Angeles");
      // 日本の 12/23 12:00 は、ロサンゼルスでは 12/22 19:00
      expect(iso(dates[0]!)).toBe("2026-12-23T05:30:00.000Z");
      expect(dates).toHaveLength(REMINDER_WINDOW_DAYS);
    });

    it.each([
      // 夏時間の開始で無い時刻と、終了で 2 回ある時刻は、PostgreSQL の at time zone と同じ側を選ぶ
      ["2026-03-08T00:00:00Z", "02:30", "America/New_York", "2026-03-08T07:30:00.000Z"],
      ["2026-11-01T00:00:00Z", "01:30", "America/New_York", "2026-11-01T06:30:00.000Z"],
      ["2026-03-29T00:00:00Z", "01:30", "Europe/London", "2026-03-29T01:30:00.000Z"],
      ["2026-10-25T00:00:00Z", "01:30", "Europe/London", "2026-10-25T01:30:00.000Z"],
    ])("夏時間の切り替え %s %s %s", async (current, time, timeZone, expected) => {
      expect(iso((await first(current, time, timeZone))[0]!)).toBe(expected);
    });

    it("入浴を始めた入浴日（日本時間の朝 4 時区切り）は、予定の時間帯が違っても予約しない", async () => {
      const { ops, pending } = statefulDevice("2026-12-23T12:00:00+09:00");
      ops.readPlan.mockResolvedValue({ time: "08:00", timeZone: "America/Los_Angeles" }); // 日本の翌 01:00
      await reconcileReminders(ops, { userId: "u1", enabled: true });
      expect([...pending].map(photoDay)).toContain("2026-12-23");
      await reconcileReminders(ops, { userId: "u1", bathDate: "2026-12-23" });
      expect([...pending].map(photoDay)).not.toContain("2026-12-23");
      expect(pending.size).toBeGreaterThan(0);
    });

    it.each(["", "Invalid/Zone"])("時間帯が無い・使えない（%j）ときは、別の時間帯で予約せず、以前の予約も止める", async (timeZone) => {
      const { ops, pending } = statefulDevice("2026-12-23T12:00:00+09:00");
      await reconcileReminders(ops, { userId: "u1", enabled: true });
      ops.readPlan.mockResolvedValue({ time: "21:30", timeZone });
      expect(await reconcileReminders(ops, { userId: "u1" })).toBe("unavailable");
      expect(pending.size).toBe(0);
    });

    it("端末の処理は bath_plans の time_zone も読む", () => {
      const source = readFileSync(new URL("../../mobile/src/shared/localReminders.ts", import.meta.url), "utf8");
      expect(source).toContain('.select("planned_time, time_zone")');
    });
  });

  describe("予定の読み取りが返らないとき（圏外・通信の固まり）", () => {
    type Plan = { time: string; timeZone: string } | null;
    const tokyo = (time: string): Plan => ({ time, timeZone: "Asia/Tokyo" });
    // 直列の待ちに詰まったら "stuck"
    const settled = <T,>(run: Promise<T>) =>
      Promise.race([run, new Promise<"stuck">((resolve) => setTimeout(() => resolve("stuck"), 200))]);

    async function stuckDevice() {
      const device = statefulDevice("2026-12-23T12:00:00+09:00");
      const enqueue = createReminderQueue();
      await enqueue(device.ops, { userId: "u1", enabled: true });
      expect(device.pending.size).toBe(REMINDER_WINDOW_DAYS);
      let respond!: (plan: Plan) => void;
      device.ops.readPlan.mockClear();
      device.ops.readPlan.mockReturnValueOnce(new Promise<Plan>((resolve) => { respond = resolve; }));
      return { ...device, enqueue, respond: (plan: Plan) => respond(plan) };
    }

    it.each([
      ["通知オフ", { userId: "u1", enabled: false }],
      ["ログアウト（SIGNED_OUT）", { userId: null, signedOut: true }],
    ])("%sは待たずに取り消して保存し、遅れて届いた予定で戻さない", async (_name, stop) => {
      const { ops, enqueue, pending, saved, respond } = await stuckDevice();
      const first = enqueue(ops, { userId: "u1" });
      // 停止より前に待ち行列に入った同期（入浴の記録を含む）も、通信を待たせない
      const second = enqueue(ops, { userId: "u1", bathDate: "2026-12-22" });
      ops.readPlan.mockReturnValueOnce(new Promise<Plan>(() => {}));
      expect(await settled(enqueue(ops, stop))).toBe("off");
      expect(pending.size).toBe(0);
      expect(saved()).toMatchObject({ userId: null, dates: [] });

      respond(tokyo("21:30"));
      expect(await settled(first)).toBe("unavailable");
      expect(await settled(second)).toBe("unavailable");
      expect(await enqueue(ops, { userId: "u1" })).toBe("off");
      expect(pending.size).toBe(0);
      expect(saved()).toMatchObject({ userId: null, dates: [] });
    });

    it.each(["u1", "u2"])("オフの後の明示のオン（%s）は、遅れて届いた以前の予定で上書きしない", async (user) => {
      const { ops, enqueue, pending, saved, respond } = await stuckDevice();
      const old = enqueue(ops, { userId: "u1" });
      const off = enqueue(ops, { userId: null, signedOut: true });
      const on = enqueue(ops, { userId: user, enabled: true, confirmedPlan: "20:15", confirmedTimeZone: "Asia/Tokyo" });
      expect(await settled(off)).toBe("off");
      expect(await settled(on)).toBe("scheduled");
      const expected = reminderDates("20:15", ops.now(), null, null, "Asia/Tokyo");
      expect([...pending]).toEqual(expected);
      respond(tokyo("23:00"));
      await old;
      expect([...pending]).toEqual(expected);
      expect(saved()).toMatchObject({ userId: user, dates: expected });
    });

    it("停止の要求が無くても時間切れで次の同期に進み、予約は保つ", async () => {
      const { ops, enqueue, pending, respond } = await stuckDevice();
      const before = [...pending];
      vi.useFakeTimers();
      try {
        const first = enqueue(ops, { userId: "u1" });
        const next = enqueue(ops, { userId: "u1" });
        await vi.advanceTimersByTimeAsync(REMINDER_PLAN_TIMEOUT_MS - 1);
        expect([...pending]).toEqual(before);
        expect(ops.readPlan).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1);
        expect(await first).toBe("unavailable");
        expect(await next).toBe("scheduled");
        const after = [...pending];
        respond(tokyo("23:00"));
        await vi.advanceTimersByTimeAsync(0);
        expect([...pending]).toEqual(after);
      } finally {
        vi.useRealTimers();
      }
    });

    it("停止の後に、打ち切られた同期の結果を画面の状態にしない", async () => {
      const { ops, enqueue } = await stuckDevice();
      const shown: (string | null)[] = [];
      const show = createLatestOnly<string>((status) => { shown.push(status); });
      const sync = show(() => enqueue(ops, { userId: "u1" }));
      const off = show(() => enqueue(ops, { userId: "u1", enabled: false }));
      await settled(Promise.all([sync, off]));
      expect(shown).toEqual([null, null, "off"]);
    });

    it("同期中（status が null）でも、通知オフとログアウトは押せる", () => {
      const source = readFileSync(new URL("../../mobile/src/screens/SettingsScreen.tsx", import.meta.url), "utf8");
      expect(source).toContain('label="通知をオフにする" disabled={loggingOut}');
      expect(source).toContain('label="ログアウト" disabled={loggingOut}');
      expect(source).toContain('label="通知をオンにする" disabled={status === null || loggingOut}');
    });

    it("表示名の保存の通信中でも、プロフィールのログアウトは押せて、二重には実行しない", () => {
      const source = readFileSync(new URL("../../mobile/src/screens/ProfileScreen.tsx", import.meta.url), "utf8");
      expect(source).toContain('label="ログアウト" onPress={logout} disabled={loggingOut}');
      expect(source).toContain("if (logoutInFlight.current) return;");
    });

    it("端末の処理はこの待ち行列を使う", () => {
      const source = readFileSync(new URL("../../mobile/src/shared/localReminders.ts", import.meta.url), "utf8");
      expect(source).toContain("const enqueueReminder = createReminderQueue();");
      expect(source).toContain("return enqueueReminder({");
    });
  });

  it("予約が一部失敗したら保存の日時も空にし、通知していない日をブロックしない", async () => {
    const { ops, pending, saved, setNow } = statefulDevice("2026-12-23T12:00:00+09:00");
    ops.schedule.mockImplementationOnce(async (date) => { pending.add(date); }).mockRejectedValueOnce(new Error("limit"));
    expect(await reconcileReminders(ops, { userId: "u1", enabled: true })).toBe("unavailable");
    expect(pending.size).toBe(0);
    expect(saved()).toMatchObject({ userId: "u1", dates: [] });

    // 失敗した予約の時刻を過ぎてから予定を遅くしても、今日は通知できる
    setNow("2026-12-23T22:00:00+09:00");
    ops.readPlan.mockResolvedValue({ time: "23:00", timeZone: "Asia/Tokyo" });
    expect(await reconcileReminders(ops, { userId: "u1" })).toBe("scheduled");
    expect(pending.has(Date.parse("2026-12-23T23:00:00+09:00"))).toBe(true);
  });

  it("設定とログアウトは端末通知の停止に接続し、文言を責めない", () => {
    const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
    const settings = read("mobile/src/screens/SettingsScreen.tsx");
    const app = read("mobile/App.tsx");
    const profile = read("mobile/src/screens/ProfileScreen.tsx");
    expect(settings).toContain("試作画面");
    expect(settings).toContain("通知をオンにする");
    expect(settings).toContain("通知をオフにする");
    expect(settings).toContain('label="ログアウト" disabled={loggingOut}');
    expect(settings).toContain("if (logoutInFlight.current) return;");
    expect(app).toMatch(/await refreshReminders\(false\);\s*await supabase\?\.auth\.signOut/);
    expect(app).toContain("createLatestOnly<ReminderStatus>(setReminderStatus)");
    expect(profile).toMatch(/await beforeLogout\?\.\(\);\s*await supabase.auth.signOut/);
    expect(reminderCopy.body).not.toMatch(/今すぐ|必ず|入らないと|罰|失う/);
    expect(JSON.parse(read("mobile/app.json")).expo.plugins).toContainEqual(["expo-notifications", { enableRemoteNotifications: false }]);
  });
});
