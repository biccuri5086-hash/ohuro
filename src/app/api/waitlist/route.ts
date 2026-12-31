import { NextResponse } from "next/server";
import { parseSenderDisplay } from "@/lib/waitlist/confirmation-mail";
import { clientKeyFrom, getWaitlist, checkSameOrigin, WaitlistConfigError } from "@/server/waitlist";
import { logWaitlistMetric } from "@/server/waitlist/metrics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 4096;

export async function POST(request: Request) {
  let waitlist;
  try {
    waitlist = getWaitlist();
  } catch (e) {
    console.error(e instanceof WaitlistConfigError ? `[waitlist] ${e.message}` : "[waitlist] init failed");
    logWaitlistMetric({ metric: "register_result", reason: "unavailable" });
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
  if (!checkSameOrigin("POST /api/waitlist", request.headers.get("origin"), waitlist.env.baseUrl)) {
    logWaitlistMetric({ metric: "register_result", reason: "forbidden_origin" });
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  if (!request.headers.get("content-type")?.includes("application/json")) {
    logWaitlistMetric({ metric: "register_result", reason: "unsupported_media_type" });
    return NextResponse.json({ error: "unsupported_media_type" }, { status: 415 });
  }
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    logWaitlistMetric({ metric: "register_result", reason: "payload_too_large" });
    return NextResponse.json({ error: "payload_too_large" }, { status: 413 });
  }
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    logWaitlistMetric({ metric: "register_result", reason: "bad_request" });
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  try {
    const result = await waitlist.service.register({
      email: body.email,
      consent: body.consent,
      marketingOptIn: body.marketingOptIn,
      utm: body.utm,
      lp: body.lp,
      honeypot: body.website,
      elapsedMs: body.elapsedMs,
      clientKey: clientKeyFrom(request.headers),
      resend: body.resend,
    });
    switch (result.status) {
      case "accepted":
        // 登録直後の画面に出す送信元（確認メールの From と同じ。受信者に見える値）。判定結果によらず同じ形で返す
        return NextResponse.json({ ok: true, sender: parseSenderDisplay(waitlist.env.emailFrom) }, { status: 202 });
      case "invalid_email":
        return NextResponse.json({ error: "invalid_email" }, { status: 400 });
      case "consent_required":
        return NextResponse.json({ error: "consent_required" }, { status: 400 });
      case "rate_limited":
        return NextResponse.json({ error: "rate_limited" }, { status: 429 });
    }
  } catch {
    // 例外の詳細（接続文字列・メールアドレス等）はログに出さない
    console.error("[waitlist] register failed");
    logWaitlistMetric({ metric: "register_result", reason: "server_error" });
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
}
