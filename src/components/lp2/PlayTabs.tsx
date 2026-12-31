"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";

type Tab = "battle" | "yado";

/**
 * 「遊んでみよう」の切り替え。おためしバトルと湯宿を試すを、同じ場所に重ねて置く（ページを短くするため）。
 * 見えていない側も、画面の外に隠すだけで取り除かない（遊びかけの状態が消えない）。
 * data-play-tab="battle|yado" の付いたリンクを押すと、その側に切り替わる。押したリンクがこの中にあるときは、切り替えの見出しの位置へ動かす。
 * battle が null のとき（凍結 D-323-2 で LP_SHOW_BATTLE が false）は、切り替えを出さず、湯宿を試すだけを出す。
 * 通信・保存・計測はしない。
 */
export function PlayTabs({
  battle,
  yado,
  className,
  tabClassName,
  tabOnClassName,
  barClassName,
}: {
  battle: ReactNode | null;
  yado: ReactNode;
  className?: string;
  tabClassName?: string;
  tabOnClassName?: string;
  barClassName?: string;
}) {
  const hasBattle = battle !== null && battle !== undefined;
  const [tab, setTab] = useState<Tab>(hasBattle ? "battle" : "yado");
  const id = useId();
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const a = e.target instanceof Element ? e.target.closest("a[data-play-tab]") : null;
      const v = a?.getAttribute("data-play-tab");
      if (v !== "battle" && v !== "yado") return;
      if (v === "battle" && !hasBattle) return;
      setTab(v);
      // 移動先（#yado など）は、切り替わるまで隠れていて飛べないため、こちらで動かす
      if (a && root.current?.contains(a)) {
        e.preventDefault();
        requestAnimationFrame(() => root.current?.scrollIntoView({ block: "start" }));
      }
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [hasBattle]);

  const tabs: { key: Tab; label: string }[] = [
    { key: "battle", label: "おためしバトル" },
    { key: "yado", label: "湯宿を試す" },
  ];

  if (!hasBattle) {
    return (
      <div className={className} ref={root}>
        {yado}
      </div>
    );
  }

  return (
    <div className={className} ref={root}>
      <div className={barClassName} role="tablist" aria-label="遊んでみよう">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            id={`${id}-tab-${t.key}`}
            aria-selected={tab === t.key}
            aria-controls={`${id}-panel-${t.key}`}
            className={`${tabClassName ?? ""} ${tab === t.key ? (tabOnClassName ?? "") : ""}`}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}-panel-battle`} aria-labelledby={`${id}-tab-battle`} hidden={tab !== "battle"}>
        {battle}
      </div>
      <div role="tabpanel" id={`${id}-panel-yado`} aria-labelledby={`${id}-tab-yado`} hidden={tab !== "yado"}>
        {yado}
      </div>
    </div>
  );
}
