import type { Metadata } from "next";
import { notFound } from "next/navigation";
import CharacterMotion from "@/components/lab/CharacterMotion";
import { isLabEnabled } from "@/lib/lab/enabled";

// キャラクターの動き（呼吸・跳ね）の試作。開発用。本番では src/proxy.ts とこの検査の両方で 404 にする
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "キャラクターの動きの試作（開発用）| おふろクエスト",
  robots: { index: false, follow: false },
};

export default function CharacterMotionLabPage() {
  if (!isLabEnabled()) notFound();
  return (
    <main className="simple-page">
      <h1>キャラクターの動きの試作（開発用）</h1>
      <p>
        docs/art/ANIMATION_SPEC.md の規則（案・仮）の範囲で、CSS だけで作った試作です。数値はすべて仮で、承認前なので LP・アプリには使っていません。
        動きを減らす設定（prefers-reduced-motion）では、どれも止まります。
      </p>

      <h2>1. 呼吸（繰り返し）</h2>
      <p>高さ +2.5%・周期 3.4 秒。規則の「同時に動くのは 2 要素まで」に合わせ、動かすのは 2 体だけです。右の 2 体は比較用の静止画です。</p>
      <div style={{ display: "flex", gap: 24, flexWrap: "wrap", alignItems: "flex-end" }}>
        <div style={{ width: 140 }}>
          <CharacterMotion id="yuzunyan" breathe />
        </div>
        <div style={{ width: 140 }}>
          <CharacterMotion id="furopen" breathe />
        </div>
        <div style={{ width: 140 }}>
          <CharacterMotion id="yuzunyan" />
        </div>
        <div style={{ width: 140 }}>
          <CharacterMotion id="furopen" />
        </div>
      </div>

      <h2>2. 跳ね（タップで 1 回）</h2>
      <p>0.8 秒の単発。つぶれ 8%・のび 5%。タップしたときだけ動き、繰り返しません。</p>
      <div style={{ display: "flex", gap: 24, flexWrap: "wrap", alignItems: "flex-end" }}>
        <div style={{ width: 140 }}>
          <CharacterMotion id="asahigitsune" hop />
        </div>
        <div style={{ width: 140 }}>
          <CharacterMotion id="rakkoru" hop />
        </div>
        <div style={{ width: 140 }}>
          <CharacterMotion id="yuzukapi" hop />
        </div>
      </div>

      <h2>3. 呼吸 + 跳ね</h2>
      <p>呼吸しながら、タップで 1 回跳ねます。</p>
      <div style={{ width: 160 }}>
        <CharacterMotion id="mizuhane" breathe hop />
      </div>
    </main>
  );
}
