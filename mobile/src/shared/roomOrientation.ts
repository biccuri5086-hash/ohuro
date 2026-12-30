// 退室時の縦固定が、遅れて完了した入室時の横固定に上書きされるのを防ぐ。
export function bindRoomOrientation(
  pending: { current: Promise<void> },
  lock: () => Promise<void>,
  subscribe: (listener: (state: string) => void) => { remove(): void },
) {
  let current = true;
  function apply() {
    pending.current = pending.current.then(async () => {
      if (current) await lock();
    }).catch(() => console.warn("画面の向きを切り替えられませんでした。"));
  }
  apply();
  const subscription = subscribe(state => {
    if (state === "active") apply();
  });
  return () => {
    current = false;
    subscription.remove();
  };
}
