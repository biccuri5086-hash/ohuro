import { dayToBlock, localDay, reminderDates } from "./reminder-plan";

export type ReminderStatus = "off" | "scheduled" | "no-plan" | "denied" | "unavailable";
export type ReminderPreferences = { userId: string | null; dates: number[]; blockedDay: string | null };

type ReminderOperations = {
  readPreferences(): Promise<ReminderPreferences>;
  storePreferences(preferences: ReminderPreferences): Promise<void>;
  cancel(): Promise<void>;
  permission(request: boolean): Promise<boolean>;
  readPlan(userId: string): Promise<string | null>;
  schedule(date: number): Promise<void>;
  now(): Date;
};

export async function reconcileReminders(
  ops: ReminderOperations,
  request: { userId: string | null; enabled?: boolean; confirmedPlan?: string | null; completedDay?: string },
): Promise<ReminderStatus> {
  let preferences = await ops.readPreferences();
  const userId = request.userId && (request.enabled === true ||
    (request.enabled !== false && preferences.userId === request.userId)) ? request.userId : null;

  async function reset(user: string | null) {
    await ops.cancel();
    const blockedDay = request.completedDay === localDay(ops.now()) ? request.completedDay : dayToBlock(ops.now(), preferences.dates, preferences.blockedDay);
    preferences = { userId: user, dates: [], blockedDay };
    await ops.storePreferences(preferences);
  }

  // ログアウト・オフ・アカウント変更の場合は、通信前に以前の予約を止める。
  if (!userId || preferences.userId !== userId) {
    await reset(userId);
    if (!userId) return "off";
  }

  // 完了日は先に保存し、予定を読み直せない場合にも当日の予約を止める。
  if (request.completedDay) await reset(userId);

  if (!await ops.permission(request.enabled === true)) {
    await reset(userId);
    return "denied";
  }

  let planned: string | null;
  try {
    // 予定保存・削除に成功した直後は確認済み時刻を使用する。
    planned = request.confirmedPlan !== undefined ? request.confirmedPlan : await ops.readPlan(userId);
  } catch {
    // 同じ利用者の一時的な通信失敗では、端末にある予約を維持する。
    return "unavailable";
  }

  await reset(userId);
  if (!planned) return "no-plan";
  const dates = reminderDates(planned, ops.now(), preferences.blockedDay);
  await ops.storePreferences({ ...preferences, dates });
  try {
    for (const date of dates) {
      if (date > ops.now().getTime()) await ops.schedule(date);
    }
  } catch {
    // 一部だけの予約に失敗した場合は再同期で復元できるようにする。
    await ops.cancel();
    return "unavailable";
  }
  return "scheduled";
}
