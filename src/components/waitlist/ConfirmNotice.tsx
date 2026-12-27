import Link from "next/link";
import { CONFIRM_NOTICES, type ConfirmNotice as Notice, type ConfirmNoticeKey } from "@/lib/waitlist/confirm-notice";

/** 確認リンクの状態の案内（見出し・説明・登録フォームへの入口）。確認ページと結果ページで共通 */
export function ConfirmNotice({ status }: { status: ConfirmNoticeKey }) {
  const notice: Notice = CONFIRM_NOTICES[status];
  return (
    <>
      <h1>{notice.title}</h1>
      {notice.body.map((text) => (
        <p key={text}>{text}</p>
      ))}
      {notice.signup && (
        <p>
          {/* どの LP から登録したかは分からないため、トップの登録フォームへ案内する */}
          <Link href="/#signup" className={`${notice.signup === "primary" ? "button-primary" : "button-secondary"} button-block`}>
            もう一度登録する
          </Link>
        </p>
      )}
    </>
  );
}
