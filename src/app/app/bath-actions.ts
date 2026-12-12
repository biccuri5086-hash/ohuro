"use server";

import { revalidatePath } from "next/cache";
import { normalizeTimeZone, parsePlannedTime } from "@/lib/app/bath";
import { getCurrentUser } from "@/server/auth/client";

// 入浴予定時刻・入浴開始・完了の記録（Issue #119）。
//  - 利用者の JWT で DB の関数を呼ぶ（service_role は使わない）。関数の中で auth.uid() の本人の行だけを扱う
//  - 時刻は DB（サーバー）の now() で決める。端末から時刻は送らない（送るのは時間帯の名前だけ）

export type BathState = { status: "idle" | "saved" | "cleared" | "started" | "already_started" | "finished" | "invalid" | "error" };

export async function saveBathPlan(_prev: BathState, form: FormData): Promise<BathState> {
  const time = parsePlannedTime(form.get("planned_time"));
  if (time === null) return { status: "invalid" };
  const { supabase, user } = await getCurrentUser();
  if (!supabase || !user) return { status: "error" };
  const { error } = await supabase.rpc("set_bath_plan", {
    p_planned_time: time,
    p_time_zone: normalizeTimeZone(form.get("time_zone")),
  });
  if (error) return { status: "error" };
  revalidatePath("/app");
  return { status: "saved" };
}

export async function clearBathPlan(): Promise<BathState> {
  const { supabase, user } = await getCurrentUser();
  if (!supabase || !user) return { status: "error" };
  const { error } = await supabase.from("bath_plans").delete().eq("user_id", user.id);
  if (error) return { status: "error" };
  revalidatePath("/app");
  return { status: "cleared" };
}

export async function startBath(_prev: BathState, form: FormData): Promise<BathState> {
  const { supabase, user } = await getCurrentUser();
  if (!supabase || !user) return { status: "error" };
  const { data, error } = await supabase
    .rpc("record_bath_start", { p_time_zone: normalizeTimeZone(form.get("time_zone")) })
    .select("started_at, created_at")
    .single();
  if (error || !data) return { status: "error" };
  revalidatePath("/app");
  // 同じ入浴日の記録がすでにあれば、DB は既存の記録を返す（開始時刻は変わらない）
  const row = data as { started_at: string; created_at: string };
  return { status: isNewlyStarted(row) ? "started" : "already_started" };
}

/** 今回の呼び出しで作った記録か。DB は同じトランザクションで started_at・created_at を now() にするため、既存の記録なら 2 つとも過去になる */
function isNewlyStarted(row: { started_at: string; created_at: string }): boolean {
  return Date.now() - Date.parse(row.created_at) < 60_000;
}

export async function finishBath(_prev: BathState, form: FormData): Promise<BathState> {
  const raw = form.get("record_id");
  if (typeof raw !== "string" || !/^\d{1,18}$/.test(raw)) return { status: "invalid" };
  const { supabase, user } = await getCurrentUser();
  if (!supabase || !user) return { status: "error" };
  const { error } = await supabase.rpc("record_bath_finish", { p_record_id: raw });
  if (error) return { status: "error" };
  revalidatePath("/app");
  return { status: "finished" };
}
