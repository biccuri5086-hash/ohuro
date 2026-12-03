import { NextResponse, type NextRequest } from "next/server";
import { isLabEnabled, isLabPath } from "@/lib/lab/enabled";

// 開発用の試作（/lab 以下のページと、public/lab の判定用ファイル）を本番では 404 にする（Issue #38）
export function proxy(request: NextRequest) {
  if (isLabPath(request.nextUrl.pathname) && !isLabEnabled()) {
    return new NextResponse("Not Found", { status: 404, headers: { "X-Robots-Tag": "noindex" } });
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/lab", "/lab/:path*"],
};
