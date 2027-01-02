import { isValidTimeZone } from "./bath";
import { bathDay, dayToBlock, reminderDates } from "./reminder-plan";

export type ReminderStatus = "off" | "scheduled" | "no-plan" | "denied" | "unavailable";
// blockedDay: 予定時刻が過ぎた端末の日付。bathedDay: 入浴を始めた入浴日（bath_records.bath_date）。
export type ReminderPreferences = { userId: string | null; dates: number[]; blockedDay: string | null; bathedDay?: string | null };

export type ReminderOperations = {
  readPreferences(): Promise<ReminderPreferences>;
  storePreferences(preferences: ReminderPreferences): Promise<void>;
  cancel(): Promise<void>;
  permission(request: boolean): Promise<boolean>;
  readPlan(userId: string): Promise<{ time: string; timeZone: string } | null>;
  schedule(date: number): Promise<void>;
  now(): Date;
};

export type ReminderRequest = {
  userId: string | null; enabled?: boolean; confirmedPlan?: string | null; confirmedTimeZone?: string; bathDate?: string;
  signedOut?: boolean;
};

export async function reconcileReminders(
  ops: ReminderOperations,
  request: ReminderRequest,
): Promise<ReminderStatus> {
  // session が無いだけでは未確定（圏外でトークンが切れたままの起動など）。予約も通知オンの設定も変えない。
  if (!request.userId && !request.signedOut && request.enabled !== false) return "unavailable";
  let preferences = await ops.readPreferences();
  const userId = request.userId && (request.enabled === true ||
    (request.enabled !== false && preferences.userId === request.userId)) ? request.userId : null;

  async function reset(user: string | null) {
    await ops.cancel();
    const blockedDay = dayToBlock(ops.now(), preferences.dates, preferences.blockedDay);
    const previousBathed = preferences.bathedDay ?? null;
    const bathedDay = request.bathDate && (!previousBathed || request.bathDate > previousBathed) ? request.bathDate : previousBathed;
    preferences = { userId: user, dates: [], blockedDay, ...(bathedDay ? { bathedDay } : {}) };
    await ops.storePreferences(preferences);
  }

  async function scheduleDates(dates: number[]): Promise<boolean> {
    await ops.storePreferences({ ...preferences, dates });
    preferences = { ...preferences, dates };
    try {
      for (const date of dates) {
        if (date > ops.now().getTime()) await ops.schedule(date);
      }
    } catch {
      // 一部だけの予約に失敗した場合は再同期で復元できるようにする。
      // 取り消した日時は残さない（残すと、通知していない日が「予定を過ぎた日」になる）。
      await ops.cancel();
      preferences = { ...preferences, dates: [] };
      await ops.storePreferences(preferences);
      return false;
    }
    return true;
  }

  // ログアウト・オフ・アカウント変更の場合は、通信前に以前の予約を止める。
  if (!userId || preferences.userId !== userId) {
    await reset(userId);
    if (!userId) return "off";
  }

  // 入浴日は先に保存し、予定を読み直せない場合にもその日の予約を止める。
  const previousDates = preferences.dates;
  if (request.bathDate) await reset(userId);

  if (!await ops.permission(request.enabled === true)) {
    await reset(userId);
    return "denied";
  }

  let planned: { time: string; timeZone?: string } | null;
  try {
    // 予定保存・削除に成功した直後は確認済み時刻を使用する。
    planned = request.confirmedPlan === undefined
      ? await ops.readPlan(userId)
      : request.confirmedPlan === null ? null : { time: request.confirmedPlan, timeZone: request.confirmedTimeZone };
  } catch {
    // 同じ利用者の一時的な通信失敗では、端末にある予約を維持する。
    // 入浴の記録で止めた直後は、ほかの日の予約を戻す。
    if (request.bathDate) await scheduleDates(previousDates.filter((date) => date > ops.now().getTime() && bathDay(date) !== preferences.bathedDay));
    return "unavailable";
  }

  await reset(userId);
  if (!planned) return "no-plan";
  // 時間帯が使えないときは、別の時間帯の時刻で予約しない。
  if (planned.timeZone !== undefined && !isValidTimeZone(planned.timeZone)) return "unavailable";
  const dates = reminderDates(planned.time, ops.now(), preferences.blockedDay, preferences.bathedDay, planned.timeZone);
  return (await scheduleDates(dates)) ? "scheduled" : "unavailable";
}
