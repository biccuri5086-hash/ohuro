import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { decideAppGate, isAppEnabled, isAppPath } from "@/lib/app/gate";
import { isLabEnabled, isLabPath } from "@/lib/lab/enabled";
import { readAuthEnv } from "@/server/auth/config";

const NOT_FOUND = () => new NextResponse("Not Found", { status: 404, headers: { "X-Robots-Tag": "noindex" } });

// 開発用の試作（/lab 以下のページと、public/lab の判定用ファイル）を本番では 404 にする（Issue #38）
// アプリ本体（/app・/login・/auth）は、開いてよい環境だけで出し、ゲームの画面はログインしている人だけにする（Issue #118）
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (isLabPath(pathname)) {
    return isLabEnabled() ? NextResponse.next() : NOT_FOUND();
  }
  if (!isAppPath(pathname)) return NextResponse.next();

  const enabled = isAppEnabled();
  if (!enabled) return NOT_FOUND();

  // ログイン状態の確認と、期限の近いセッションの更新（@supabase/ssr の推奨の形）
  let response = NextResponse.next({ request });
  let hasUser = false;
  const env = readAuthEnv();
  if (env) {
    const supabase = createServerClient(env.supabaseUrl, env.supabaseAnonKey, {
      cookieOptions: { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/" },
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (list) => {
          for (const { name, value } of list) request.cookies.set(name, value);
          response = NextResponse.next({ request });
          for (const { name, value, options } of list) response.cookies.set(name, value, options);
        },
      },
    });
    const { data, error } = await supabase.auth.getUser();
    hasUser = !error && Boolean(data.user);
  }

  const decision = decideAppGate({ pathname, search, enabled, hasUser });
  if (decision.kind === "not_found") return NOT_FOUND();
  if (decision.kind === "login") {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    url.searchParams.set("next", decision.next);
    return NextResponse.redirect(url);
  }
  response.headers.set("X-Robots-Tag", "noindex");
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = {
  matcher: ["/lab", "/lab/:path*", "/app", "/app/:path*", "/login", "/login/:path*", "/auth/:path*"],
};
