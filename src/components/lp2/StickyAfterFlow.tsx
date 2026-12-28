"use client";

import { useEffect, useState } from "react";
import { track } from "@/lib/analytics/track";

/**
 * 下部固定の登録の帯（/yado2 用）。
 * 「ゲームの流れ」を読み終える（afterId の要素が画面の上に抜ける）までは出さない。
 * 登録フォーム（#signup）が見えている間と、入力中は隠す。
 * 見た目の class と計測（cta_click）は、共通の StickyCta と同じ。見出しだけ「登録特典」にしている
 * （共通の部品は /yado でも使うため、変えない）。
 */
export function StickyAfterFlow({ afterId }: { afterId: string }) {
  const [past, setPast] = useState(false);
  const [formVisible, setFormVisible] = useState(false);
  const [formFocused, setFormFocused] = useState(false);
  const [keyVisible, setKeyVisible] = useState(false);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const el = document.getElementById(afterId);
    const signupEl = document.getElementById("signup");
    // IntersectionObserver が無い端末では、共通の StickyCta も出ない（既存の動作）ので、何もしない
    if (!el || typeof IntersectionObserver === "undefined") return;
    const flowIo = new IntersectionObserver((entries) => {
      for (const e of entries) setPast(!e.isIntersecting && e.boundingClientRect.top < 0);
    });
    const formIo = new IntersectionObserver(
      (entries) => {
        for (const e of entries) setFormVisible(e.isIntersecting);
      },
      { threshold: 0.08 },
    );
    // パシャリの節（#key）も、本文に帯が重なって見にくいので、見えている間は隠す
    const keyEl = document.getElementById("key");
    const keyIo = new IntersectionObserver((entries) => {
      for (const e of entries) setKeyVisible(e.isIntersecting);
    });
    if (keyEl) keyIo.observe(keyEl);
    // おためしバトルの最中は、遊ぶ画面をふさがないよう隠す（終わったら、また出す）
    const battleEl = document.getElementById("battle-demo");
    let battleVisible = false;
    const syncPlaying = () => setPlaying(battleVisible && battleEl?.dataset.playing === "true");
    const battleIo = new IntersectionObserver((entries) => {
      for (const e of entries) battleVisible = e.isIntersecting;
      syncPlaying();
    });
    const battleMo = new MutationObserver(syncPlaying);
    if (battleEl) {
      battleIo.observe(battleEl);
      battleMo.observe(battleEl, { attributes: true, attributeFilter: ["data-playing"] });
    }
    flowIo.observe(el);
    if (signupEl) formIo.observe(signupEl);

    const onFocusIn = (e: FocusEvent) => {
      if (signupEl && e.target instanceof Node && signupEl.contains(e.target)) setFormFocused(true);
    };
    const onFocusOut = (e: FocusEvent) => {
      if (!signupEl) return;
      const next = e.relatedTarget;
      if (!(next instanceof Node) || !signupEl.contains(next)) setFormFocused(false);
    };
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    return () => {
      flowIo.disconnect();
      formIo.disconnect();
      keyIo.disconnect();
      battleIo.disconnect();
      battleMo.disconnect();
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
    };
  }, [afterId]);

  const visible = past && !formVisible && !formFocused && !keyVisible && !playing;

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
