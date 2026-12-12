import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { safeNextPath } from "@/lib/app/gate";
import { getCurrentUser } from "@/server/auth/client";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = {
  title: "ログイン | おふろクエスト",
  robots: { index: false, follow: false },
  referrer: "same-origin",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const { next: rawNext, error } = await searchParams;
  const next = safeNextPath(rawNext);
  const { user } = await getCurrentUser();
  if (user) redirect(next);
  return (
    <main className="simple-page">
      <h1>ログイン</h1>
      <p>メールアドレスを入れると、ログイン用のリンクが届きます。パスワードはありません。</p>
      {error === "link" && <p role="alert">リンクが無効か、期限が切れています。もう一度リンクを送ってください。</p>}
      <LoginForm next={next} />
      <p>
        <small>開発中の画面です。</small>
      </p>
    </main>
  );
}
