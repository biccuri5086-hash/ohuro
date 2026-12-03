"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import norenLeft from "@/assets/furniture/noren-left.webp";
import norenRight from "@/assets/furniture/noren-right.webp";
import norenRod from "@/assets/furniture/noren-rod.webp";

// 初回訪問のときだけ、全画面で「のれんをくぐる」開始演出を出す（Issue #66。所有者がセッション内で試作 v3 を承認し、布が折れてしわができる動きを依頼したので v4 にした）。
// - 夜の家の入口（寒色）の前に、のれんが掛かっている。棒と布の上端は動かさず、布の裾が外へ押されてひだになる
// - 約 3 秒・1 回だけ（所有者の依頼で 1.05 秒から延ばした。ANIMATION_SPEC の「演出」: 3 秒以内・スキップ可）。くぐった後はのれんを残さない。タップで飛ばせる
// - 動きを減らす設定（prefers-reduced-motion: reduce）では出さない（globals.css）
// - 2 回目以降は出さない。端末の localStorage に「見た」印（SEEN_KEY）だけを残す。送信はしない
// - JavaScript が動かないときも、CSS だけで少し遅れて消える（操作を邪魔し続けない）

export const SEEN_KEY = "ohuro_noren_seen";

// CSS だけの保険の消え方（globals.css の nr-out、3.5 秒後）が始まる前に動かし始められないときは、動きを出さない
// （一度消えたのれんが、もう一度現れるのを防ぐ）
const LATEST_START_MS = 1500;

// のれんの直後で同期的に実行し、2 回目以降は描画前に隠す（チラつきを防ぐ）
const HIDE_IF_SEEN = `try{if(localStorage.getItem(${JSON.stringify(SEEN_KEY)})){var e=document.currentScript.previousElementSibling;e&&(e.style.display="none")}}catch(_){}`;

/** 布の形の決め方（仮の値。見た目の調整で変える） */
const FOLD = {
  rows: 12, // 横の帯の数
  cols: 8, // 縦の列の数（ひだの数の目安）
  inner: 0.85, // 裾で、内側の端が外へ動く量（布の幅に対する割合）
  outer: 0.15, // 外側の端の動きの、内側の端に対する割合
  hill: 0.45, // 山の列の縮みにくさ（小さいほど縮まない）
  valley: 1.55, // 谷の列の縮みやすさ
  durationMs: 1700,
  delayMs: 500,
};

/**
 * 布を「縦の列 × 横の帯」のマスに分け、裾ほど内側の端が外へ押されて縮む形に動かす。
 * 列ごとに山（明るく広い）と谷（暗く狭い）を交互に作り、ひだに見せる。棒に付いた上端は動かさない。
 */
function buildFolds(panel: HTMLElement, side: "left" | "right", src: string, imgW: number, imgH: number): Animation[] {
  const W = panel.getBoundingClientRect().width;
  if (!W) return [];
  const H = (W * imgH) / imgW;
  const { rows: N, cols: M } = FOLD;
  const hs = H / N;
  const cw = W / M;
  const left = side === "left";
  const inner = (y: number) => FOLD.inner * W * (y / H) ** 2;
  const outer = (y: number) => FOLD.outer * inner(y);
  const k = (y: number) => (inner(y) - outer(y)) / W; // 縮む割合
  const colW = (c: number, y: number) => cw * (c % 2 === 0 ? 1 - FOLD.hill * k(y) : 1 - FOLD.valley * k(y));
  const timing: KeyframeAnimationOptions = {
    duration: FOLD.durationMs,
    delay: FOLD.delayMs,
    easing: "cubic-bezier(.4,0,.25,1)",
    fill: "both",
  };
  const url = `url("${src}")`;
  const frag = document.createDocumentFragment();
  const cells: [HTMLElement, Keyframe[], HTMLElement, Keyframe[]][] = [];
  for (let r = 0; r < N; r++) {
    const y0 = r * hs;
    const y1 = y0 + hs;
    const ym = y0 + hs / 2;
    for (let c = 0; c < M; c++) {
      // c は外側から数えた列。ox はその列の元の位置（布の左端から）
      const ox = left ? c * cw : W - (c + 1) * cw;
      const before = (y: number) => {
        let x = 0;
        for (let j = 0; j < c; j++) x += colW(j, y);
        return x;
      };
      // 動いた後の列の左端（左の布は外＝左、右の布は外＝右）
      const pos = (y: number) => (left ? -outer(y) + before(y) : W + outer(y) - before(y) - colW(c, y));
      const x0 = pos(y0);
      const skew = (Math.atan((pos(y1) - x0) / hs) * 180) / Math.PI;
      const cell = document.createElement("div");
      cell.className = "nr-cell";
      const at = `${-ox}px ${-y0}px`;
      Object.assign(cell.style, {
        left: `${ox}px`,
        top: `${y0}px`,
        width: `${cw + 1.5}px`, // 継ぎ目が見えないよう少し重ねる
        height: `${hs + 1.5}px`,
        backgroundImage: url,
        backgroundSize: `${W}px ${H}px`,
        backgroundPosition: at,
      });
      const shade = document.createElement("div");
      shade.className = `nr-shade ${c % 2 === 0 ? "nr-hill" : "nr-valley"} nr-${side}`;
      Object.assign(shade.style, {
        maskImage: url,
        maskSize: `${W}px ${H}px`,
        maskPosition: at,
        webkitMaskImage: url,
        webkitMaskSize: `${W}px ${H}px`,
        webkitMaskPosition: at,
      });
      cell.append(shade);
      frag.append(cell);
      cells.push([
        cell,
        [
          { transform: "translateX(0) skewX(0deg) scaleX(1)" },
          { transform: `translateX(${x0 - ox}px) skewX(${skew}deg) scaleX(${colW(c, ym) / cw})` },
        ],
        shade,
        [{ opacity: 0 }, { opacity: Math.min(1, k(ym) / 0.4) }],
      ]);
    }
  }
  panel.style.height = `${H}px`;
  panel.append(frag);
  panel.classList.add("nr-folded");
  return cells.flatMap(([cell, ck, shade, sk]) => [cell.animate(ck, timing), shade.animate(sk, timing)]);
}

export function NorenIntro() {
  const ref = useRef<HTMLDivElement>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (el.style.display === "none" || reduce) {
      setDone(true);
      return;
    }
    try {
      window.localStorage.setItem(SEEN_KEY, "1");
    } catch {
      // 保存できない環境（プライベートブラウズ等）では、次回もう一度出るだけ
    }
    let cancelled = false;
    const anims: Animation[] = [];
    const imgs = Array.from(el.querySelectorAll("img"));
    const ready = Promise.all(imgs.map((i) => i.decode().catch(() => undefined)));
    Promise.race([ready, new Promise((r) => setTimeout(r, 500))]).then(() => {
      if (cancelled) return;
      if (performance.now() > LATEST_START_MS) {
        setDone(true);
        return;
      }
      const [pl, pr] = Array.from(el.querySelectorAll<HTMLElement>(".nr-panel"));
      if (pl && pr) {
        anims.push(
          ...buildFolds(pl, "left", norenLeft.src, norenLeft.width, norenLeft.height),
          ...buildFolds(pr, "right", norenRight.src, norenRight.width, norenRight.height),
        );
      }
      el.classList.add("nr-run");
    });
    return () => {
      cancelled = true;
      anims.forEach((a) => a.cancel());
    };
  }, []);

  if (done) return null;
  return (
    <>
      {/* 飾りの演出なので読み上げない。タップ（クリック）で飛ばせる */}
      <div
        ref={ref}
        className="nr-intro"
        aria-hidden="true"
        suppressHydrationWarning
        onClick={() => setDone(true)}
        onAnimationEnd={(e) => {
          // 消える動き（nr-out・nr-out-run）を最後まで再生したときだけ外す
          if (e.target === e.currentTarget && e.elapsedTime > 0) setDone(true);
        }}
      >
        <HouseBackground />
        <div className="nr-noren">
          <div className="nr-rod">
            <Image src={norenRod} alt="" unoptimized priority />
          </div>
          <div className="nr-panels">
            <div className="nr-panel">
              <Image src={norenLeft} alt="" unoptimized priority />
            </div>
            <div className="nr-panel">
              <Image src={norenRight} alt="" unoptimized priority />
            </div>
          </div>
        </div>
      </div>
      <script dangerouslySetInnerHTML={{ __html: HIDE_IF_SEEN }} />
    </>
  );
}

/** 夜の家の入口（寒色）。のれんの左右に縦の線（柱・壁の端）を置かない */
function HouseBackground() {
  return (
    <svg className="nr-bg" viewBox="0 0 390 844" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id="nr-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#26355a" />
          <stop offset="1" stopColor="#5d7fa6" />
        </linearGradient>
        <linearGradient id="nr-inside" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2a3652" />
          <stop offset=".75" stopColor="#3b4d6c" />
          <stop offset="1" stopColor="#4a5d7d" />
        </linearGradient>
        <pattern id="nr-tile" width="26" height="14" patternUnits="userSpaceOnUse">
          <rect width="26" height="14" fill="#3a4a66" />
          <path d="M0 13 Q13 2 26 13" fill="none" stroke="#56688a" strokeWidth="2" />
        </pattern>
        <pattern id="nr-shoji" width="40" height="40" patternUnits="userSpaceOnUse">
          <path d="M0 0H40M0 0V40" stroke="#5b6f92" strokeWidth="2" opacity=".55" />
        </pattern>
      </defs>
      <rect width="390" height="844" fill="url(#nr-sky)" />
      <circle cx="320" cy="70" r="16" fill="#e9eef5" opacity=".9" />
      <circle cx="60" cy="40" r="1.6" fill="#fff" />
      <circle cx="140" cy="90" r="1.2" fill="#fff" />
      <circle cx="250" cy="30" r="1.4" fill="#fff" />
      <rect x="-10" y="140" width="410" height="46" fill="url(#nr-tile)" />
      <rect x="-10" y="184" width="410" height="10" fill="#2b3850" />
      <rect x="0" y="194" width="390" height="570" fill="url(#nr-inside)" />
      <rect x="60" y="300" width="270" height="300" fill="url(#nr-shoji)" />
      <rect x="60" y="300" width="270" height="300" fill="#e8eef6" opacity=".08" />
      <rect x="0" y="764" width="390" height="80" fill="#7f8a99" />
      <rect x="30" y="756" width="330" height="16" rx="3" fill="#a9b3bf" />
      <ellipse cx="22" cy="748" rx="22" ry="24" fill="#4f8a6b" />
      <rect x="10" y="744" width="24" height="24" fill="#6c7a8f" />
      <ellipse cx="368" cy="748" rx="22" ry="24" fill="#4f8a6b" />
      <rect x="356" y="744" width="24" height="24" fill="#6c7a8f" />
    </svg>
  );
}
