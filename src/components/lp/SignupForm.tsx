"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { captureUtm, withLpTag } from "@/lib/waitlist/attribution";
import { CONSENT_TEXT_MARKETING } from "@/lib/waitlist/consent";
import { CONFIRMATION_SUBJECT } from "@/lib/waitlist/reward";
import { isValidEmail, type Utm } from "@/lib/waitlist/validation";

type ErrorTarget = "email" | "consent" | "general";

type State =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "done" }
  | { kind: "error"; message: string; target: ErrorTarget };

const ERROR_MESSAGES: Record<string, string> = {
  invalid_email: "メールアドレスの形式が正しくありません。入力内容をご確認ください。",
  consent_required: "登録には、プライバシーポリシーとリリース情報の受信への同意が必要です。",
  rate_limited: "短時間に多くの送信がありました。しばらく時間をおいてからお試しください。",
};

export type SignupFormEvent = "form_view" | "form_start" | "form_submit";

export function SignupForm({ onEvent }: { onEvent?: (name: SignupFormEvent) => void }) {
  const [state, setState] = useState<State>({ kind: "idle" });
  const shownAt = useRef<number>(0);
  const utm = useRef<Utm>({});
  const formRef = useRef<HTMLFormElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const consentRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    shownAt.current = Date.now();
    let storage: Storage | undefined;
    try {
      storage = window.sessionStorage;
    } catch {
      storage = undefined;
    }
    utm.current = withLpTag(captureUtm(window.location.search, storage), window.location.pathname);
    // フォームが画面に入ったら1回だけ「フォーム表示」を記録（G0-5）
    const el = formRef.current;
    if (!el || !onEvent || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        onEvent("form_view");
        io.disconnect();
      }
    });
    io.observe(el);
    return () => io.disconnect();
  }, [onEvent]);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (state.kind === "sending") return; // 二重送信防止
    const data = new FormData(e.currentTarget);
    const email = String(data.get("email") ?? "");
    if (!isValidEmail(email)) {
      setState({ kind: "error", message: ERROR_MESSAGES.invalid_email!, target: "email" });
      emailRef.current?.focus();
      return;
    }
    if (data.get("consent") !== "yes") {
      setState({ kind: "error", message: ERROR_MESSAGES.consent_required!, target: "consent" });
      consentRef.current?.focus();
      return;
    }
    setState({ kind: "sending" });
    onEvent?.("form_submit");
    try {
      const res = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email,
          consent: true,
          marketingOptIn: data.get("marketing") === "yes",
          utm: utm.current,
          website: String(data.get("website") ?? ""),
          elapsedMs: Date.now() - shownAt.current,
        }),
      });
      if (res.ok) {
        setState({ kind: "done" });
        return;
      }
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      const code = body.error ?? "";
      const target: ErrorTarget = code === "invalid_email" ? "email" : code === "consent_required" ? "consent" : "general";
      setState({
        kind: "error",
        message: ERROR_MESSAGES[code] ?? "送信できませんでした。時間をおいてもう一度お試しください。",
        target,
      });
    } catch {
      setState({
        kind: "error",
        message: "通信できませんでした。電波の良い場所でもう一度お試しください。",
        target: "general",
      });
    }
  }

  if (state.kind === "done") {
    return (
      <div className="signup-done" role="status">
        <span className="signup-done-badge">あと1ステップ</span>
        <p className="signup-done-title">確認メールを送りました</p>
        <p className="signup-done-body">
          <strong>メールのボタンを押すまで、登録は完了しません。</strong>
          <br />
          24時間以内に、メール内のリンクから「登録を確認する」を押してください。
        </p>
        <p className="signup-done-body">
          件名：<strong>{CONFIRMATION_SUBJECT}</strong>
        </p>
        <p className="signup-done-body">登録が完了した方は、無料10連ガチャ＋限定お湯わらし「あさひぎつね」の対象になる予定です。</p>
        <p className="signup-done-sub">※届かない場合は、迷惑メールフォルダもご確認ください。期限が切れたら、もう一度登録してください。</p>
      </div>
    );
  }

  const emailInvalid = state.kind === "error" && state.target === "email";
  const consentInvalid = state.kind === "error" && state.target === "consent";

  return (
    <form ref={formRef} className="signup-form" onSubmit={onSubmit} noValidate>
      <div className="field-group">
        <label htmlFor="email" className="field-label">
          メールアドレス
          <span className="consent-badge is-req">必須</span>
        </label>
        <input
          ref={emailRef}
          id="email"
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          required
          maxLength={254}
          placeholder="you@example.com"
          className={`field-input${emailInvalid ? " is-invalid" : ""}`}
          aria-invalid={emailInvalid || undefined}
          aria-describedby={emailInvalid ? "signup-error" : "email-help"}
          // 入力の開始だけを記録する（入力内容は送らない）
          onInput={() => onEvent?.("form_start")}
        />
          <p id="email-help" className="field-help">
            確認メールのリンクを開くと登録完了です。
          </p>
      </div>

      {/* Bot 対策（人には見えない入力欄。入力しないでください） */}
      <div className="hp" aria-hidden="true">
        <label htmlFor="website">ウェブサイト</label>
        <input id="website" name="website" type="text" tabIndex={-1} autoComplete="off" />
      </div>

      <div className="consent-list">
        <label className={`check check-card${consentInvalid ? " is-invalid" : ""}`}>
          <input
            ref={consentRef}
            type="checkbox"
            name="consent"
            value="yes"
            required
            aria-invalid={consentInvalid || undefined}
            aria-describedby={consentInvalid ? "signup-error" : undefined}
          />
          <span className="check-text">
            <span className="consent-badge is-req" aria-hidden="true">
              必須
            </span>
            <a href="/privacy" target="_blank" rel="noopener">
              プライバシーポリシー
            </a>
            に同意し、おふろクエストのリリース情報（公開のお知らせ等）をメールで受け取ります（必須）
          </span>
        </label>

        <label className="check check-card is-optional">
          <input type="checkbox" name="marketing" value="yes" />
          <span className="check-text">
            <span className="consent-badge is-opt" aria-hidden="true">
              任意
            </span>
            {CONSENT_TEXT_MARKETING}
          </span>
        </label>
      </div>

      {state.kind === "error" && (
        <p id="signup-error" className="form-error" role="alert">
          {state.message}
        </p>
      )}

      <button type="submit" className="button-primary button-block submit-btn" disabled={state.kind === "sending"}>
        {state.kind === "sending" ? "送信中…" : "無料で事前登録する"}
      </button>

      <p className="form-note">
        リリース情報受取の手続きです（アカウント作成ではありません）。メールからいつでも配信停止・削除が可能です。
      </p>
    </form>
  );
}
