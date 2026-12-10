import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/server/auth/client";
import { ProfileForm } from "./ProfileForm";

export const metadata: Metadata = {
  title: "おふろクエスト（開発中）",
  robots: { index: false, follow: false },
  referrer: "same-origin",
};

// ゲームの画面の入口（Issue #118 では土台のみ。ゲームの中身は以降の Issue で作る）
export default async function AppHome() {
  const { supabase, user } = await getCurrentUser();
  // proxy.ts でも確かめているが、念のためここでも確かめる（多層の防御）
  if (!supabase || !user) redirect("/login");
  const { data } = await supabase.from("profiles").select("display_name").eq("user_id", user.id).maybeSingle();
  const displayName = (data?.display_name as string | null | undefined) ?? null;
  return (
    <main className="simple-page">
      <h1>{displayName ? `${displayName} さん、こんにちは` : "ようこそ"}</h1>
      <p>開発中の画面です。ゲームの中身は、これから作ります。</p>
      <ProfileForm current={displayName} />
      <form method="post" action="/auth/logout" className="section">
        <button type="submit">ログアウト</button>
      </form>
    </main>
  );
}
