"use client";

import { useSyncExternalStore } from "react";
import { track } from "@/lib/analytics/track";
import { LINE_ADD_FRIEND_CONFIG, isLineAddFriendEnabled, resolveLineAddFriendUrl } from "@/lib/line/config";
import { LINE_ADD_FRIEND_COPY } from "@/lib/line/copy";
import { captureUtm } from "@/lib/waitlist/attribution";

/** 見た目だけの部品（URL を受け取って表示する）。クリックの記録は呼び出し側が渡す */
export function LineAddFriendView({ url, onClick }: { url: string; onClick?: () => void }) {
  return (
    <div className="line-add" data-line-add-friend="true">
      <p className="line-add-lead">{LINE_ADD_FRIEND_COPY.lead}</p>
      <a className="line-add-btn" href={url} target="_blank" rel="noopener noreferrer" onClick={onClick}>
        {LINE_ADD_FRIEND_COPY.button}
        <span className="line-add-sr">{LINE_ADD_FRIEND_COPY.external}</span>
      </a>
      <p className="line-add-note">{LINE_ADD_FRIEND_COPY.note}</p>
    </div>
  );
}

function subscribe(): () => void {
  return () => {};
}

/** ブラウザでだけ、この訪問者に出す URL を求める（utm_content は読むだけで、同じ値なら何度呼んでも同じ文字列を返す） */
function currentUrl(): string | null {
  let storage: Storage | undefined;
  try {
    storage = window.sessionStorage;
  } catch {
    storage = undefined;
  }
  // 広告の識別子（utm_content）で URL を切り替える。/yado2 の目印は付けない元の値で引く
  const { utm_content } = captureUtm(window.location.search, storage);
  return resolveLineAddFriendUrl(utm_content, LINE_ADD_FRIEND_CONFIG);
}

function LineAddFriendInner() {
  // サーバーでの描画・ハイドレーション中は null（何も出さない）。ブラウザで確定してから出す
  const url = useSyncExternalStore(subscribe, currentUrl, () => null);
  if (!url) return null;
  // クリックは名前と広告の識別子だけを記録する（メールアドレス・LINE の ID・IP は扱わない）
  return <LineAddFriendView url={url} onClick={() => track("line_click")} />;
}

/**
 * LP の登録欄に出す「LINE で友だち追加」。メール登録のフォームとは独立している。
 * 友だち追加 URL（NEXT_PUBLIC_LINE_ADD_FRIEND_URL）が設定されていないときは、ボタンも注記も出さない
 */
export function LineAddFriend() {
  if (!isLineAddFriendEnabled()) return null;
  return <LineAddFriendInner />;
}
