import { NextResponse, type NextRequest } from "next/server";
import { safeNextPath } from "@/lib/app/gate";
import { createSupabaseServerClient } from "@/server/auth/client";
import { readAuthEnv } from "@/server/auth/config";

// ログインのリンクの受け口（Issue #118）。PKCE のコードをセッションに引き換え、決めたパスにだけ戻す
export async function GET(request: NextRequest) {
  const env = readAuthEnv();
  // 戻り先は APP_BASE_URL から作る（Host ヘッダーは信用しない）
  const base = env?.baseUrl ?? request.nextUrl.origin;
  const fail = () => NextResponse.redirect(new URL("/login?error=link", base), { headers: { "Cache-Control": "no-store" } });

  const code = request.nextUrl.searchParams.get("code");
  if (!code || code.length > 512) return fail();
  const supabase = await createSupabaseServerClient();
  if (!supabase) return fail();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) return fail();
  const next = safeNextPath(request.nextUrl.searchParams.get("next"));
  return NextResponse.redirect(new URL(next, base), { headers: { "Cache-Control": "no-store" } });
}
