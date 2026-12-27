"use client";

import { useSyncExternalStore } from "react";
import { track } from "@/lib/analytics/track";
import { isLineAddFriendEnabled } from "@/lib/line/config";
import { X_PROFILE_URL } from "@/lib/x/config";
import { X_FOLLOW_COPY, xFollowNote } from "@/lib/x/copy";

/** 見た目だけの部品（URL と注記を受け取って表示する）。クリックの記録は呼び出し側が渡す */
export function XFollowView({ url, note, onClick }: { url: string; note: string; onClick?: () => void }) {
  return (
    <div className="x-follow" data-x-follow="true">
      <p className="x-follow-lead">{X_FOLLOW_COPY.lead}</p>
      <a className="x-follow-btn" href={url} target="_blank" rel="noopener noreferrer" onClick={onClick}>
        {X_FOLLOW_COPY.button}
        <span className="x-follow-sr">{X_FOLLOW_COPY.external}</span>
      </a>
      <p className="x-follow-note">{note}</p>
    </div>
  );
}

function subscribe(): () => void {
  return () => {};
}

/** ブラウザでだけ、出す URL を返す（値は固定なので、何度呼んでも同じ文字列） */
function currentUrl(): string | null {
  return X_PROFILE_URL;
}

function XFollowInner() {
  // サーバーでの描画・ハイドレーション中は null（何も出さない）。ブラウザで確定してから出す。
  // LINE の部品（LineAddFriend）と同じ作りにして、LINE が後から入って X が下へ動く（レイアウトのずれ）を防ぐ
  const url = useSyncExternalStore(subscribe, currentUrl, () => null);
  if (!url) return null;
  return <XFollowView url={url} note={xFollowNote(isLineAddFriendEnabled())} onClick={() => track("x_click")} />;
}

/**
 * LP の登録欄に出す「X でフォローする」（Issue #278・第 1 段階）。メール登録・LINE とは独立している。
 * X の URL（NEXT_PUBLIC_X_PROFILE_URL）が設定されていないとき（または許可されない形式のとき）は、リンクも注記も出さない。
 * クリックは名前と広告の識別子だけを記録する（メールアドレス・X のアカウント・IP は扱わない）
 */
export function XFollow() {
  if (!X_PROFILE_URL) return null;
  return <XFollowInner />;
}
