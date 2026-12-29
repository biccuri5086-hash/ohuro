"use client";

import { useEffect, useState } from "react";
import { track } from "@/lib/analytics/track";
import { hasReachedHalf } from "@/lib/analytics/scroll";
import { LineAddFriend } from "./LineAddFriend";
import { SignupForm, type SignupFormEvent } from "./SignupForm";
import { XFollow } from "./XFollow";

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
    <a href="#signup" data-hero-cta="true" className="button-primary button-block hero-cta-btn" onClick={() => track("cta_click")}>
      {children}
    </a>
  );
}

/**
 * スマートフォン用の下部固定CTA。
 * - ファーストビューのCTAが見えている間は非表示
 * - 登録フォーム（#signup）が画面内に入ったとき、またはフォーム入力中（ソフトキーボード表示想定）は非表示
 * - HeroCta と同じ cta_click イベント（タブ単位で1回のみ送信）を使用
 */
export function StickyCta() {
  const [heroVisible, setHeroVisible] = useState(true);
  const [formVisible, setFormVisible] = useState(false);
  const [formFocused, setFormFocused] = useState(false);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const heroEl = document.querySelector("[data-hero-cta]");
    const signupEl = document.getElementById("signup");

    const heroIo = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) setHeroVisible(entry.isIntersecting);
      },
      { threshold: 0.05 },
    );
    const formIo = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) setFormVisible(entry.isIntersecting);
      },
      { threshold: 0.08 },
    );

    if (heroEl) heroIo.observe(heroEl);
    if (signupEl) formIo.observe(signupEl);

    const onFocusIn = (e: FocusEvent) => {
      if (signupEl && e.target instanceof Node && signupEl.contains(e.target)) {
        setFormFocused(true);
      }
    };
    const onFocusOut = (e: FocusEvent) => {
      if (!signupEl) return;
      const next = e.relatedTarget;
      if (!(next instanceof Node) || !signupEl.contains(next)) {
        setFormFocused(false);
      }
    };

    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);

    return () => {
      heroIo.disconnect();
      formIo.disconnect();
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
    };
  }, []);

  const visible = !heroVisible && !formVisible && !formFocused;

  return (
    <div className={`sticky-cta${visible ? " is-visible" : ""}`} aria-hidden={!visible}>
      <div className="sticky-cta-inner">
        <span className="sticky-cta-caption">特典予定：無料10連＋あさひぎつね</span>
        <a
          href="#signup"
          className="button-primary button-block sticky-cta-btn"
          tabIndex={visible ? 0 : -1}
          onClick={() => track("cta_click")}
        >
          無料で事前登録する
        </a>
      </div>
    </div>
  );
}

/**
 * 計測付きの事前登録フォーム（フォーム表示・入力開始は1回、送信は送信のたび）。
 * 友だち追加 URL が設定されているときだけ、フォームの下に「LINE で友だち追加」を並べる（Issue #273。メール登録とは独立）。
 * X の URL が設定されているときだけ、その下に「X でフォローする」を並べる（Issue #278。メール登録・LINE とは独立）
 */
export function TrackedSignupForm() {
  return (
    <>
      <SignupForm onEvent={onEvent} />
      <LineAddFriend />
      <XFollow />
    </>
  );
}

function onEvent(name: SignupFormEvent) {
  track(name, { once: name !== "form_submit" });
}
