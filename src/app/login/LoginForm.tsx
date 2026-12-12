"use client";

import { useActionState } from "react";
import { sendLoginLink, type LoginState } from "./actions";

const MESSAGES: Record<Exclude<LoginState["status"], "idle">, string> = {
  sent: "ログイン用のリンクをメールで送りました。メールを開いて、リンクを押してください。届かない場合は、迷惑メールのフォルダもご確認ください。",
  invalid: "メールアドレスの形式が正しくありません。",
  unavailable: "ログインは準備中です。",
  error: "送信できませんでした。少し時間をおいてから、もう一度お試しください。",
};

export function LoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(sendLoginLink, { status: "idle" });
  return (
    <form action={action} className="section">
      <input type="hidden" name="next" value={next} />
      <label htmlFor="login-email">メールアドレス</label>
      <input id="login-email" name="email" type="email" autoComplete="email" required maxLength={254} />
      <button type="submit" disabled={pending}>
        {pending ? "送信中…" : "ログイン用のリンクを送る"}
      </button>
      {state.status !== "idle" && (
        <p role="status" aria-live="polite">
          {MESSAGES[state.status]}
        </p>
      )}
    </form>
  );
}
