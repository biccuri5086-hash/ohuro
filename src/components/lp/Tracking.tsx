"use client";

import { useEffect } from "react";
import { track } from "@/lib/analytics/track";
import { hasReachedHalf } from "@/lib/analytics/scroll";
import { SignupForm, type SignupFormEvent } from "./SignupForm";

/** LP 表示を1回記録する */
export function PageViewTracker() {
  useEffect(() => {
    track("lp_view");
  }, []);
  return null;
}

/** ページの 50% までスクロールしたら1回記録する（定義は EXPERIMENT_PLAN.md 4.1） */
export function ScrollTracker() {
  useEffect(() => {
    let done = false;
    let frame = 0;
    const check = () => {
      frame = 0;
      if (done) return;
      const doc = document.documentElement;
      if (hasReachedHalf(window.scrollY, doc.scrollHeight, window.innerHeight)) {
        done = true;
        window.removeEventListener("scroll", onScroll);
        track("scroll_50");
      }
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(check);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);
  return null;
}

/** ヒーローの登録ボタン（押したことを1回記録する。移動の動作は普通のリンクのまま） */
export function HeroCta({ children }: { children: React.ReactNode }) {
  return (
    <a href="#signup" className="button-primary button-block" onClick={() => track("cta_click")}>
      {children}
    </a>
  );
}

/** 計測付きの事前登録フォーム（フォーム表示・入力開始は1回、送信は送信のたび） */
export function TrackedSignupForm() {
  return <SignupForm onEvent={onEvent} />;
}

function onEvent(name: SignupFormEvent) {
  track(name, { once: name !== "form_submit" });
}
