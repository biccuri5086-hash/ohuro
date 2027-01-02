// 部屋の画面だけを横にする（DECISIONS.md D-322-1・Issue #395）ための、向きの固定の順番の管理。画面・環境に依存しない。
// 退室の縦固定が、遅れて終わった入室の横固定に上書きされないように、固定は 1 つずつ順に行う。
// アプリに戻ったとき（active）は、固定し直す

export function bindRoomOrientation(
  pending: { current: Promise<void> },
  lock: () => Promise<void>,
  subscribe: (listener: (state: string) => void) => { remove(): void },
) {
  let current = true;
  function apply() {
    pending.current = pending.current
      .then(async () => {
        if (current) await lock();
      })
      .catch(() => console.warn("画面の向きを切り替えられませんでした。"));
  }
  apply();
  const subscription = subscribe((state) => {
    if (state === "active") apply();
  });
  return () => {
    current = false;
    subscription.remove();
  };
}
