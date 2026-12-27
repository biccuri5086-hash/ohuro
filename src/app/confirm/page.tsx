import type { Metadata } from "next";
import Link from "next/link";
import { ConfirmNotice } from "@/components/waitlist/ConfirmNotice";
import type { ConfirmNoticeKey } from "@/lib/waitlist/confirm-notice";
import { CONSENT_TEXT_MARKETING } from "@/lib/waitlist/consent";
import { getWaitlist } from "@/server/waitlist";
import { logWaitlistMetric, type ConfirmPageReason } from "@/server/waitlist/metrics";
import type { ConfirmLookup } from "@/server/waitlist/service";

export const metadata: Metadata = {
  title: "事前登録の確認 | おふろクエスト",
  robots: { index: false, follow: false },
  referrer: "same-origin",
};

export const dynamic = "force-dynamic";

type View = { kind: "form"; marketingDefault: boolean } | { kind: "notice"; status: ConfirmNoticeKey };

/** 使えないリンクの状態ごとの、表示する案内と件数の記録に使う語 */
const UNUSABLE: Record<Exclude<ConfirmLookup["status"], "usable">, { notice: ConfirmNoticeKey; reason: ConfirmPageReason }> = {
  already_confirmed: { notice: "already_confirmed", reason: "token_already_confirmed" },
  superseded: { notice: "superseded", reason: "token_superseded" },
  unsubscribed: { notice: "unsubscribed", reason: "token_unsubscribed" },
  expired: { notice: "expired", reason: "token_expired" },
  not_found: { notice: "invalid", reason: "token_not_found" },
};

/**
 * リンクの状態から、確認ボタンを出すか、案内を出すかを決める。読み取りだけで状態は変えない。
 * 表示の件数（開いたが押していない人の見分け用）には、トークン・メールアドレスを記録しない。
 * メールの自動チェック（リンクの事前読み込み）による表示も件数に含まれる。
 */
async function resolveView(token: string): Promise<View> {
  const record = (reason: ConfirmPageReason) => logWaitlistMetric({ metric: "confirm_page_view", reason });
  try {
    const found = await getWaitlist().service.lookupConfirmation(token);
    if (found.status === "usable") {
      record("token_usable");
      return { kind: "form", marketingDefault: found.marketingOptIn };
    }
    const { notice, reason } = UNUSABLE[found.status];
    record(reason);
    return { kind: "notice", status: notice };
  } catch {
    // 状態を読めなかっただけで、リンクは有効かもしれない。ボタンは出し、押したときの判定に任せる
    console.error("[waitlist] confirm page lookup failed");
    record("lookup_error");
    return { kind: "form", marketingDefault: false };
  }
}

export default async function ConfirmPage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const { token } = await searchParams;
  const valid = typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token);
  if (!valid) logWaitlistMetric({ metric: "confirm_page_view", reason: "token_malformed" });
  const view: View = valid ? await resolveView(token) : { kind: "notice", status: "invalid" };
  if (view.kind === "notice") {
    return (
      <main className="simple-page">
        <ConfirmNotice status={view.status} />
        <p>
          <Link href="/">トップページへ戻る</Link>
        </p>
      </main>
    );
  }
  return (
    <main className="simple-page">
      <h1>事前登録の確認</h1>
      <p>下のボタンを押すと、おふろクエストの事前登録（リリース情報の受け取り）が完了します。</p>
      <form method="post" action="/api/waitlist/confirm">
        <input type="hidden" name="token" value={token} />
        <p>
          <label>
            <input type="checkbox" name="marketing_opt_in" defaultChecked={view.marketingDefault} /> {CONSENT_TEXT_MARKETING}
          </label>
        </p>
        <p>リリース情報の受け取りには、このチェックは必要ありません。</p>
        <button type="submit" className="button-primary">
          登録を確認する
        </button>
      </form>
    </main>
  );
}
