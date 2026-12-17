"use client";

import { track } from "@/lib/analytics/track";

/**
 * ページ中ほどの登録ボタン。#signup へ移動するだけの普通のリンク。
 * 押したことは、ヒーローの登録ボタン・下部固定ボタンと同じ cta_click に記録する（タブ単位で 1 回。新しいイベントは作らない）。
 */
export function InlineCta({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <a href="#signup" className={className} onClick={() => track("cta_click")}>
      {children}
    </a>
  );
}
