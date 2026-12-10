"use server";

import { revalidatePath } from "next/cache";
import { normalizeDisplayName } from "@/lib/app/profile";
import { getCurrentUser } from "@/server/auth/client";

export type ProfileState = { status: "idle" | "saved" | "invalid" | "error" };

// 表示名の変更（Issue #118）。利用者の JWT で書き込み、RLS で本人の行だけに限る（service_role は使わない）
export async function updateDisplayName(_prev: ProfileState, form: FormData): Promise<ProfileState> {
  const name = normalizeDisplayName(form.get("display_name"));
  if (name === null) return { status: "invalid" };
  const { supabase, user } = await getCurrentUser();
  if (!supabase || !user) return { status: "error" };
  const { error } = await supabase.from("profiles").update({ display_name: name }).eq("user_id", user.id);
  if (error) return { status: "error" };
  revalidatePath("/app");
  return { status: "saved" };
}
