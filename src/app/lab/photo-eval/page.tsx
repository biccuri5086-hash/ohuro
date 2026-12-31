import type { Metadata } from "next";
import { notFound } from "next/navigation";
import PhotoEval from "@/components/lab/PhotoEval";
import { isLabEnabled } from "@/lib/lab/enabled";

// 写真チェックの認識精度をまとめて測る画面（Issue #77・G1-5、#39・G1-3）。開発用。本番では src/proxy.ts とこの検査の両方で 404 にする
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "写真チェックの精度をまとめて測る（開発用）| おふろクエスト",
  robots: { index: false, follow: false },
};

export default function PhotoEvalLabPage() {
  if (!isLabEnabled()) notFound();
  return (
    <main className="simple-page">
      <h1>写真チェックの精度をまとめて測る（開発用）</h1>
      <PhotoEval />
    </main>
  );
}
