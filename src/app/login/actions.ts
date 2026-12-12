"use server";

import { isValidEmail, normalizeEmail } from "@/lib/waitlist/validation";
import { safeNextPath } from "@/lib/app/gate";
import { createSupabaseServerClient } from "@/server/auth/client";
import { loginRedirectUrl, readAuthEnv } from "@/server/auth/config";

export type LoginState = { status: "idle" | "sent" | "invalid" | "unavailable" | "error" };

// ログインのリンクをメールで送る（Issue #118）
//  - パスワードは使わない。リンクは 1 回限り・期限つきで、PKCE により申し込んだブラウザでしか使えない（Supabase Auth）
//  - そのメールアドレスにアカウントがあるかどうかを画面に出さない（あってもなくても同じ表示）
//  - 送信の回数の上限は Supabase Auth の設定で行う（SECURITY.md 3.1）
//  - メールアドレスをログに出さない
export async function sendLoginLink(_prev: LoginState, form: FormData): Promise<LoginState> {
  const raw = form.get("email");
  if (!isValidEmail(raw)) return { status: "invalid" };
  const env = readAuthEnv();
  const supabase = await createSupabaseServerClient();
  if (!env || !supabase) return { status: "unavailable" };
  const next = safeNextPath(form.get("next"));
  const { error } = await supabase.auth.signInWithOtp({
    email: normalizeEmail(raw),
    options: { emailRedirectTo: loginRedirectUrl(env.baseUrl, next), shouldCreateUser: true },
  });
  if (error) {
    // 回数の上限に達した場合も含め、詳細（メールアドレス等）は出さない
    console.error("login link failed", { status: error.status ?? null, code: error.code ?? null });
    return { status: "error" };
  }
  return { status: "sent" };
}
