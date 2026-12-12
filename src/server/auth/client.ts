import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { readAuthEnv } from "./config";

// サーバー（Server Component・Server Action・Route Handler）で使う Supabase のクライアント（Issue #118）。
//  - ログイン状態は Cookie に入れる。Cookie は @supabase/ssr が HttpOnly・Secure・SameSite=Lax で扱う
//  - 本人かどうかは必ず auth.getUser()（Supabase に問い合わせて確かめる）で判定する。getSession() の値は信用しない
//  - データの読み書きは anon キー＋利用者の JWT で行い、RLS で本人のデータだけに絞る（service_role は使わない）
export async function createSupabaseServerClient() {
  const env = readAuthEnv();
  if (!env) return null;
  const store = await cookies();
  return createServerClient(env.supabaseUrl, env.supabaseAnonKey, {
    cookieOptions: { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/" },
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          for (const { name, value, options } of list) store.set(name, value, options);
        } catch {
          // Server Component からは Cookie を書けない。セッションの更新は proxy.ts で行う
        }
      },
    },
  });
}

/** 確かめた上でのログイン中の利用者（いなければ null） */
export async function getCurrentUser() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { supabase: null, user: null } as const;
  const { data, error } = await supabase.auth.getUser();
  return { supabase, user: error ? null : data.user } as const;
}
