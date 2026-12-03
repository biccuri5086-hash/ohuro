import { NextResponse } from "next/server";
import { getWaitlist, checkSameOrigin } from "@/server/waitlist";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 確認ページのボタン（フォーム POST）で確認を確定する。
// GET のリンクで即確定しないのは、メールのセキュリティ機能がリンクを自動で開いて誤確認するのを防ぐため。
export async function POST(request: Request) {
  let status = "invalid";
  let surveyToken: string | undefined;
  let base: string | undefined;
  try {
    const waitlist = getWaitlist();
    base = waitlist.env.baseUrl;
    if (checkSameOrigin("POST /api/waitlist/confirm", request.headers.get("origin"), base)) {
      const form = await request.formData();
      // 宣伝メールの同意は、確認ページでメールの受信者が選んだ値だけを使う
      const marketingOptIn = form.get("marketing_opt_in") === "on";
      const result = await waitlist.service.confirm(form.get("token"), { marketingOptIn });
      status = result.status;
      surveyToken = result.surveyToken;
    }
  } catch {
    console.error("[waitlist] confirm failed");
    status = "error";
  }
  const target = new URL("/confirm/result", base ?? request.url);
  target.searchParams.set("status", status);
  if (surveyToken) target.searchParams.set("survey", surveyToken);
  return NextResponse.redirect(target, { status: 303 });
}
