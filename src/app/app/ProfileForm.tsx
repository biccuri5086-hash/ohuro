"use client";

import { useActionState } from "react";
import { DISPLAY_NAME_MAX } from "@/lib/app/profile";
import { updateDisplayName, type ProfileState } from "./actions";

const MESSAGES: Record<Exclude<ProfileState["status"], "idle">, string> = {
  saved: "保存しました。",
  invalid: `表示名は 1〜${DISPLAY_NAME_MAX} 文字で入れてください。`,
  error: "保存できませんでした。もう一度お試しください。",
};

export function ProfileForm({ current }: { current: string | null }) {
  const [state, action, pending] = useActionState<ProfileState, FormData>(updateDisplayName, { status: "idle" });
  return (
    <form action={action} className="section">
      <label htmlFor="display-name">表示名</label>
      <input id="display-name" name="display_name" defaultValue={current ?? ""} maxLength={DISPLAY_NAME_MAX} required />
      <button type="submit" disabled={pending}>
        {pending ? "保存中…" : "保存する"}
      </button>
      {state.status !== "idle" && (
        <p role="status" aria-live="polite">
          {MESSAGES[state.status]}
        </p>
      )}
    </form>
  );
}
