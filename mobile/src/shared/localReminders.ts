import type { SupabaseClient } from "@supabase/supabase-js";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { reminderCopy } from "../../../src/lib/app/reminder-plan";
import { reconcileReminders, type ReminderPreferences, type ReminderStatus } from "../../../src/lib/app/reminder-reconcile";
export type { ReminderStatus } from "../../../src/lib/app/reminder-reconcile";
import { formatPlannedTime } from "../shared/app";
import { deviceTimeZone } from "./timeZone";

const storageKey = "bath-reminders";
const channelId = "bath-reminders";
const prefix = "ohuro-bath-reminder:";
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };


Notifications.setNotificationHandler({
  handleNotification: async (notification) => ({
    shouldShowBanner: notification.request.identifier.startsWith(prefix),
    shouldShowList: notification.request.identifier.startsWith(prefix),
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

async function readPreferences(): Promise<ReminderPreferences> {
  const raw = await SecureStore.getItemAsync(storageKey, options);
  return raw ? JSON.parse(raw) as ReminderPreferences : { userId: null, dates: [], blockedDay: null };
}
async function storePreferences(preferences: ReminderPreferences) {
  await SecureStore.setItemAsync(storageKey, JSON.stringify(preferences), options);
}

async function cancelReminders() {
  const pending = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(pending.filter((request) => request.identifier.startsWith(prefix))
    .map((request) => Notifications.cancelScheduledNotificationAsync(request.identifier)));
}

let queue: Promise<unknown> = Promise.resolve();

export function updateReminders(
  supabase: SupabaseClient | null, userId: string | null, enabled?: boolean, confirmedPlan?: string | null, bathDate?: string,
  signedOut?: boolean,
): Promise<ReminderStatus> {
  const run = queue.then(async (): Promise<ReminderStatus> => {
    try {
      return await reconcileReminders({
        readPreferences,
        storePreferences,
        cancel: cancelReminders,
        async permission(request) {
          if (Platform.OS === "android") {
            await Notifications.setNotificationChannelAsync(channelId, {
              name: "入浴予定",
              importance: Notifications.AndroidImportance.DEFAULT,
              sound: null,
            });
          }
          let permission = await Notifications.getPermissionsAsync();
          if (!permission.granted && request) permission = await Notifications.requestPermissionsAsync();
          return permission.granted;
        },
        async readPlan(activeUser) {
          if (!supabase) throw new Error("unavailable");
          const { data, error } = await supabase.from("bath_plans").select("planned_time, time_zone").eq("user_id", activeUser).maybeSingle();
          if (error) throw error;
          const time = formatPlannedTime(data?.planned_time as string | undefined);
          return time ? { time, timeZone: String(data?.time_zone ?? "") } : null;
        },
        async schedule(date) {
          await Notifications.scheduleNotificationAsync({
            identifier: prefix + date,
            content: { ...reminderCopy },
            trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date, channelId },
          });
        },
        now: () => new Date(),
        // 保存の直後の予定は、BathScreen が set_bath_plan に渡したのと同じ、端末の時間帯で予約する。
      }, { userId: supabase ? userId : null, enabled, confirmedPlan, confirmedTimeZone: deviceTimeZone(), bathDate, signedOut });
    } catch {
      // オフ・ログアウトや確定済みの予定削除は、保存エラー時も停止を試みる。
      if (signedOut || enabled === false || confirmedPlan !== undefined || bathDate !== undefined) {
        try { await cancelReminders(); } catch { /* 次回の同期で再確認する */ }
      }
      return "unavailable";
    }
  });
  queue = run;
  return run;
}
