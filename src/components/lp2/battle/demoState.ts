"use client";

import { useSyncExternalStore } from "react";

// おためしバトルの初勝利で「湯上がりケープ」の着用イメージを解放する、ページを開いている間だけの記憶。
// 保存もしない・送信もしない（再読み込みで消える）。コインや報酬の確定ではなく、デモの演出だけ。
let capeUnlocked = false;
const listeners = new Set<() => void>();

export function unlockCape(): void {
  if (capeUnlocked) return;
  capeUnlocked = true;
  listeners.forEach((f) => f());
}

export const isCapeUnlocked = (): boolean => capeUnlocked;

export function useCapeUnlocked(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => capeUnlocked,
    () => false,
  );
}
