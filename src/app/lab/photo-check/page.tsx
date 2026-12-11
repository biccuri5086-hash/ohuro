import type { Metadata } from "next";
import { notFound } from "next/navigation";
import PhotoCheck from "@/components/lab/PhotoCheck";
import { isLabEnabled } from "@/lib/lab/enabled";

// 写真チェックの試作（Issue #38・G1-2）。開発用。本番では src/proxy.ts とこの検査の両方で 404 にする
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "写真チェックの試作（開発用）| おふろクエスト",
  robots: { index: false, follow: false },
};

export default function PhotoCheckLabPage() {
  if (!isLabEnabled()) notFound();
  return (
    <main className="simple-page">
      <h1>写真チェックの試作（開発用）</h1>
      <PhotoCheck />
    </main>
  );
}
