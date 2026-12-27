import type { Metadata } from "next";
import Link from "next/link";
import { ConfirmNotice } from "@/components/waitlist/ConfirmNotice";
import { toConfirmNoticeKey } from "@/lib/waitlist/confirm-notice";

export const metadata: Metadata = {
  title: "事前登録の確認結果 | おふろクエスト",
  robots: { index: false, follow: false },
  referrer: "same-origin",
};

export default async function ConfirmResultPage({ searchParams }: { searchParams: Promise<{ status?: string | string[]; survey?: string | string[] }> }) {
  const { status: rawStatus, survey } = await searchParams;
  const status = toConfirmNoticeKey(rawStatus);
  const surveyOk = status === "confirmed" && typeof survey === "string" && /^[A-Za-z0-9_-]{43}$/.test(survey);
  return (
    <main className="simple-page">
      <ConfirmNotice status={status} />
      {surveyOk && (
        <section className="section">
          <h2 className="section-title">任意アンケートへのご協力のお願い</h2>
          <p>開発の参考にするため、4問ほどの簡単なアンケートにご協力ください。回答は任意で、答えなくても登録は完了しています。</p>
          <a href={`/survey?token=${survey}`} className="button-primary button-block">
            アンケートに答える（任意）
          </a>
        </section>
      )}
      <p>
        <Link href="/">トップページへ戻る</Link>
      </p>
    </main>
  );
}
