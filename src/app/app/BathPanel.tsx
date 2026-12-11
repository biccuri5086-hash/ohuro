"use client";

import { useActionState, useSyncExternalStore } from "react";
import { DEFAULT_TIME_ZONE } from "@/lib/app/bath";
import { clearBathPlan, finishBath, saveBathPlan, startBath, type BathState } from "./bath-actions";

// 入浴予定時刻の設定と、入浴開始・完了の記録（Issue #119）。
// 入浴の直前に長い演出や選択を求めない（GAME_DESIGN.md 1 章）。ボタンは 1 回押すだけにする

const MESSAGES: Record<Exclude<BathState["status"], "idle">, string> = {
  saved: "予定時刻を保存しました。",
  cleared: "予定時刻を消しました。",
  started: "入浴の開始を記録しました。",
  already_started: "この入浴日の開始は、もう記録されています。",
  finished: "おふろから出たことを記録しました。",
  invalid: "時刻を 00:00〜23:59 の形で入れてください。",
  error: "記録できませんでした。もう一度お試しください。",
};

/** 端末の時間帯（例: Asia/Tokyo）。時刻そのものは送らない。サーバーでの描画中は既定値 */
function readDeviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || DEFAULT_TIME_ZONE;
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}
const noSubscribe = () => () => {};

function useDeviceTimeZone(): string {
  return useSyncExternalStore(noSubscribe, readDeviceTimeZone, () => DEFAULT_TIME_ZONE);
}

function Status({ state }: { state: BathState }) {
  if (state.status === "idle") return null;
  return (
    <p role="status" aria-live="polite">
      {MESSAGES[state.status]}
    </p>
  );
}

export type BathPanelProps = {
  plannedTime: string | null;
  /** 今日（入浴日）の記録。まだ完了していなければ完了ボタンを出す */
  openRecordId: string | null;
};

export function BathPanel({ plannedTime, openRecordId }: BathPanelProps) {
  const timeZone = useDeviceTimeZone();
  const [planState, planAction, planPending] = useActionState<BathState, FormData>(saveBathPlan, { status: "idle" });
  const [clearState, clearAction, clearPending] = useActionState<BathState, FormData>(clearBathPlan, { status: "idle" });
  const [startState, startAction, startPending] = useActionState<BathState, FormData>(startBath, { status: "idle" });
  const [finishState, finishAction, finishPending] = useActionState<BathState, FormData>(finishBath, { status: "idle" });

  return (
    <section className="section" aria-labelledby="bath-heading">
      <h2 id="bath-heading">おふろ</h2>

      {openRecordId ? (
        <form action={finishAction}>
          <input type="hidden" name="record_id" value={openRecordId} />
          <button type="submit" disabled={finishPending}>
            {finishPending ? "記録中…" : "おふろから出た"}
          </button>
          <Status state={finishState} />
        </form>
      ) : (
        <form action={startAction}>
          <input type="hidden" name="time_zone" value={timeZone} />
          <button type="submit" disabled={startPending}>
            {startPending ? "記録中…" : "いまからおふろに入る"}
          </button>
          <Status state={startState} />
        </form>
      )}

      <form action={planAction}>
        <label htmlFor="planned-time">入浴の予定時刻</label>
        <input id="planned-time" name="planned_time" type="time" step={60} defaultValue={plannedTime ?? ""} required />
        <input type="hidden" name="time_zone" value={timeZone} />
        <button type="submit" disabled={planPending}>
          {planPending ? "保存中…" : "予定を保存する"}
        </button>
        <Status state={planState} />
      </form>

      {plannedTime && (
        <form action={clearAction}>
          <button type="submit" disabled={clearPending}>
            予定を消す
          </button>
          <Status state={clearState} />
        </form>
      )}
    </section>
  );
}
