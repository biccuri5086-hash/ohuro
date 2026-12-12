import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/server/auth/client";
import { readAuthEnv } from "@/server/auth/config";

// ログアウト（Issue #118）。POST のみ（GET でのログアウトは、リンクを踏ませるだけで起きてしまうため受け付けない）
export async function POST(request: NextRequest) {
  const env = readAuthEnv();
  const base = env?.baseUrl ?? request.nextUrl.origin;
  // 別のサイトからのフォーム送信を拒否（Origin が自分のサイトと一致するときだけ）
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== new URL(base).origin) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  const supabase = await createSupabaseServerClient();
  if (supabase) await supabase.auth.signOut();
  return NextResponse.redirect(new URL("/login", base), { status: 303, headers: { "Cache-Control": "no-store" } });
}
