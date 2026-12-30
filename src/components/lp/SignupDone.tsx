"use client";

import { useEffect, useState } from "react";
import {
  CONFIRMATION_SUBJECT,
  formatSenderDisplay,
  resendAvailability,
  type SenderDisplay,
} from "@/lib/waitlist/confirmation-mail";
import { REWARD_DONE_LINE } from "@/lib/waitlist/reward";

/** 再送の結果。ok は「受け付けた」（実際に送ったかは、アドレスの存在を推測させないため画面には出さない） */
export type ResendOutcome = "ok" | "rate_limited" | "error";

type ResendUi = { kind: "idle" } | { kind: "sending" } | { kind: "done" } | { kind: "rate_limited" } | { kind: "error" };

/**
 * 登録直後の画面（仮登録の受付後）。
 * - 送信元・件名を示し、メールを探しやすくする
 * - 迷惑メールフォルダなどの確認手順を本文に出す
 * - 一定時間後に、確認メールの再送ボタンを出す（上限はサーバーが決める。画面は再送を 2 回までにとどめる）
 */
const systemNow = () => Date.now();

export function SignupDone({
  sender,
  onResend,
  now = systemNow,
}: {
  sender: SenderDisplay | null;
  onResend: () => Promise<ResendOutcome>;
  now?: () => number;
}) {
  // 待ち時間の起点: 最初の送信、または直前の再送
  const [waitStartedAt, setWaitStartedAt] = useState<number>(() => now());
  const [tick, setTick] = useState<number>(() => now());
  const [resendCount, setResendCount] = useState(0);
  const [ui, setUi] = useState<ResendUi>({ kind: "idle" });

  useEffect(() => {
    const id = setInterval(() => setTick(now()), 1000);
    return () => clearInterval(id);
  }, [now]);

  const availability = resendAvailability({ elapsedMs: tick - waitStartedAt, resendCount });

  async function resend() {
    if (ui.kind === "sending" || availability.kind !== "ready") return; // 二重送信防止
    setUi({ kind: "sending" });
    const outcome = await onResend();
    if (outcome === "error") {
      setUi({ kind: "error" }); // 送れていない可能性があるため、回数と待ち時間は進めない
      return;
    }
    // 受け付けられたときだけ再送の回数に数える（送信元ごとの上限で断られたときは数えず、待ち直してもらう）
    if (outcome === "ok") setResendCount((c) => c + 1);
    setWaitStartedAt(now());
    setTick(now());
    setUi(outcome === "ok" ? { kind: "done" } : { kind: "rate_limited" });
  }

  return (
    <div className="signup-done">
      <div role="status">
        <span className="signup-done-badge">あと1ステップ</span>
        <p className="signup-done-title">確認メールを送りました</p>
        <p className="signup-done-body">
          <strong>まだ登録は完了していません。</strong>
        </p>
        <p className="signup-done-body">
          24時間以内に、届いたメールの<strong>「確認ページを開く」</strong>ボタン（またはリンク）から確認ページを開き、
          <strong>「登録を確認する」</strong>を押すと事前登録が完了します。
        </p>
        <p className="signup-done-body">{REWARD_DONE_LINE}</p>
        <p className="signup-done-body">リンクの期限が切れたら、もう一度登録してください。</p>
      </div>

      <dl className="signup-done-meta">
        {sender && (
          <div>
            <dt>送信元</dt>
            <dd data-testid="signup-done-sender">{formatSenderDisplay(sender)}</dd>
          </div>
        )}
        <div>
          <dt>件名</dt>
          <dd data-testid="signup-done-subject">{CONFIRMATION_SUBJECT}</dd>
        </div>
      </dl>

      <section className="signup-done-help" aria-labelledby="signup-done-help-title">
        <h3 id="signup-done-help-title" className="signup-done-help-title">
          メールが見当たらないとき
        </h3>
        <ol className="signup-done-help-list">
          <li>
            <strong>迷惑メールフォルダ</strong>や、受信トレイのほかのタブ（プロモーション・更新情報など）を開いて、上の件名で探してください。
          </li>
          <li>
            ドメイン指定受信や受信拒否の設定をしている場合は、{sender ? "上の送信元のアドレス" : "送信元のアドレス"}を受信できるようにしてください。
          </li>
          <li>メールが届くまで、数分かかることがあります。</li>
        </ol>
      </section>

      <div className="signup-done-resend" data-testid="signup-done-resend">
        {availability.kind === "waiting" && (
          <p className="signup-done-resend-wait">
            それでも届かないときは、あと約 {availability.secondsLeft} 秒たつと、確認メールを再送できます。
          </p>
        )}
        {availability.kind === "ready" && (
          <button
            type="button"
            className="signup-done-resend-btn"
            onClick={resend}
            disabled={ui.kind === "sending"}
          >
            {ui.kind === "sending" ? "送信中…" : "確認メールを再送する"}
          </button>
        )}
        {availability.kind === "exhausted" && (
          <p className="signup-done-resend-wait">
            画面からの再送は、これ以上できません。24時間ほどたってから、もう一度登録をお試しください。
          </p>
        )}
        <div aria-live="polite">
          {ui.kind === "done" && (
            <p className="signup-done-resend-result">
              再送を受け付けました。数分たっても届かないときは、迷惑メールフォルダもご確認ください。
              再送した場合、前のメールのリンクは使えなくなります。いちばん新しいメールを開いてください。
              すでに登録が完了している場合は、新しいメールは届きません。
            </p>
          )}
          {ui.kind === "rate_limited" && (
            <p className="signup-done-resend-result is-error">
              短時間に多くの送信がありました。しばらく時間をおいてからお試しください。
            </p>
          )}
          {ui.kind === "error" && (
            <p className="signup-done-resend-result is-error">
              再送できませんでした。電波の良い場所で、もう一度お試しください。
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
