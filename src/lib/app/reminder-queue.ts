import { reconcileReminders, type ReminderOperations, type ReminderRequest, type ReminderStatus } from "./reminder-reconcile";

// 予定の読み取り（通信）を待つ上限【仮】。超えたら読み取り失敗と同じ扱いにして、次の同期に進む。
export const REMINDER_PLAN_TIMEOUT_MS = 10_000;

// 画面の通知の状態は、最後の要求の結果だけを出す。停止で打ち切られた先行の同期の結果で上書きしない。
export function createLatestOnly<T>(apply: (value: T | null) => void) {
  let latest = 0;
  return async function show(run: () => Promise<T>): Promise<void> {
    const request = ++latest;
    apply(null);
    const value = await run();
    if (request === latest) apply(value);
  };
}

// 端末の通知の予約と設定を触る処理を、要求の順に 1 つずつ実行する。
// 通知オフ・ログアウトの要求が来たら、それより前の要求の予定の読み取りは打ち切る（遅れて届いた応答は使わない）。
export function createReminderQueue() {
  let queue: Promise<unknown> = Promise.resolve();
  let stops = 0;
  const waiting = new Set<() => void>();

  // request 時点より後に停止の要求があるか、時間切れになったら、read の完了を待たずに失敗にする。
  async function readUnlessStopped<T>(stopsAtRequest: number, read: () => Promise<T>): Promise<T> {
    if (stopsAtRequest !== stops) throw new Error("stopped");
    let timer: ReturnType<typeof setTimeout> | undefined;
    let abort!: () => void;
    const cutoff = new Promise<never>((_resolve, reject) => {
      abort = () => reject(new Error("stopped or timed out"));
      waiting.add(abort);
      timer = setTimeout(abort, REMINDER_PLAN_TIMEOUT_MS);
    });
    try {
      return await Promise.race([read(), cutoff]);
    } finally {
      clearTimeout(timer);
      waiting.delete(abort);
    }
  }

  return function enqueue(ops: ReminderOperations, request: ReminderRequest): Promise<ReminderStatus> {
    if (request.signedOut || request.enabled === false) {
      stops++;
      for (const abort of waiting) abort();
    }
    const stopsAtRequest = stops;
    const run = queue.then(async (): Promise<ReminderStatus> => {
      try {
        return await reconcileReminders(
          { ...ops, readPlan: (userId) => readUnlessStopped(stopsAtRequest, () => ops.readPlan(userId)) },
          request,
        );
      } catch {
        // オフ・ログアウトや確定済みの予定削除は、保存エラー時も停止を試みる。
        const { signedOut, enabled, confirmedPlan, bathDate } = request;
        if (signedOut || enabled === false || confirmedPlan !== undefined || bathDate !== undefined) {
          try { await ops.cancel(); } catch { /* 次回の同期で再確認する */ }
        }
        return "unavailable";
      }
    });
    queue = run;
    return run;
  };
}
