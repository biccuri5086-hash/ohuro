import type { SupabaseClient } from "@supabase/supabase-js";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { dayToBlock, reminderCopy, reminderDates } from "../../../src/lib/app/reminder-plan";
import { formatPlannedTime } from "../shared/app";

const storageKey = "bath-reminders";
const channelId = "bath-reminders";
const prefix = "ohuro-bath-reminder:";
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
type Preferences = { userId: string | null; dates: number[]; blockedDay: string | null };
export type ReminderStatus = "off" | "scheduled" | "no-plan" | "denied" | "unavailable";

Notifications.setNotificationHandler({
  handleNotification: async (notification) => ({
    shouldShowBanner: notification.request.identifier.startsWith(prefix),
    shouldShowList: notification.request.identifier.startsWith(prefix),
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

async function readPreferences(): Promise<Preferences> {
  const raw = await SecureStore.getItemAsync(storageKey, options);
  return raw ? JSON.parse(raw) as Preferences : { userId: null, dates: [], blockedDay: null };
}
async function storePreferences(preferences: Preferences) {
  await SecureStore.setItemAsync(storageKey, JSON.stringify(preferences), options);
}

async function cancelReminders() {
  const pending = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(pending.filter((request) => request.identifier.startsWith(prefix))
    .map((request) => Notifications.cancelScheduledNotificationAsync(request.identifier)));
}

let queue: Promise<unknown> = Promise.resolve();

export function updateReminders(supabase: SupabaseClient | null, userId: string | null, enabled?: boolean): Promise<ReminderStatus> {
  const run = queue.then(async (): Promise<ReminderStatus> => {
    try {
      const previous = await readPreferences();
      await cancelReminders();
      const blockedDay = dayToBlock(new Date(), previous.dates, previous.blockedDay);
      const activeUser = userId && (enabled === true || (enabled !== false && previous.userId === userId)) ? userId : null;
      // キャンセル後の状態を保存し、再起動しても同じ日に通知を重ねない。
      await storePreferences({ userId: activeUser, dates: [], blockedDay });
      if (!activeUser || !supabase) return "off";

      if (Platform.OS === "android") {
        await Notifications.setNotificationChannelAsync(channelId, {
          name: "入浴予定",
          importance: Notifications.AndroidImportance.DEFAULT,
          sound: null,
        });
      }
      let permission = await Notifications.getPermissionsAsync();
      if (!permission.granted && enabled === true) permission = await Notifications.requestPermissionsAsync();
      if (!permission.granted) return "denied";

      const { data, error } = await supabase.from("bath_plans").select("planned_time").eq("user_id", activeUser).maybeSingle();
      if (error) return "unavailable";
      const planned = formatPlannedTime(data?.planned_time as string | undefined);
      if (!planned) return "no-plan";

      const dates = reminderDates(planned, new Date(), blockedDay);
      // 予約より先に時刻を保存する。途中で終了しても再開時に確認できる。
      await storePreferences({ userId: activeUser, dates, blockedDay });
      for (const date of dates) {
        if (date <= Date.now()) continue;
        await Notifications.scheduleNotificationAsync({
          identifier: prefix + date,
          content: { ...reminderCopy },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date, channelId },
        });
      }
      return "scheduled";
    } catch {
      try { await cancelReminders(); } catch { /* 次回の同期で再確認する */ }
      return "unavailable";
    }
  });
  queue = run;
  return run;
}
