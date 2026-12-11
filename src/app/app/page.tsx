import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { BATH_HISTORY_LIMIT, computeDelayMinutes, formatDelay, formatPlannedTime, formatRecordTime } from "@/lib/app/bath";
import { getCurrentUser } from "@/server/auth/client";
import { BathPanel } from "./BathPanel";
import { ProfileForm } from "./ProfileForm";

/** 完了を記録していない入浴を「入浴中」とみなす長さ【仮】。これより前の開始は完了ボタンを出さない */
const OPEN_RECORD_HOURS = 6;

type BathRecordRow = {
  id: number | string;
  bath_date: string;
  time_zone: string;
  planned_at: string | null;
  started_at: string;
  finished_at: string | null;
};

export const metadata: Metadata = {
  title: "おふろクエスト（開発中）",
  robots: { index: false, follow: false },
  referrer: "same-origin",
};

type ServerClient = NonNullable<Awaited<ReturnType<typeof getCurrentUser>>["supabase"]>;

/** 入浴の予定と記録を読む（RLS で本人の分だけが返る）。「入浴中」の判定はサーバーの時計で行う */
async function loadBath(supabase: ServerClient, userId: string) {
  const { data: plan } = await supabase.from("bath_plans").select("planned_time").eq("user_id", userId).maybeSingle();
  const { data: recordRows } = await supabase
    .from("bath_records")
    .select("id, bath_date, time_zone, planned_at, started_at, finished_at")
    .eq("user_id", userId)
    .order("started_at", { ascending: false })
    .limit(BATH_HISTORY_LIMIT);
  const records = (recordRows ?? []) as BathRecordRow[];
  const latest = records[0];
  const openRecordId =
    latest && latest.finished_at === null && Date.now() - Date.parse(latest.started_at) < OPEN_RECORD_HOURS * 3600 * 1000
      ? String(latest.id)
      : null;
  return { plannedTime: formatPlannedTime(plan?.planned_time as string | undefined), records, openRecordId };
}

// ゲームの画面の入口（Issue #118 では土台のみ。ゲームの中身は以降の Issue で作る）
export default async function AppHome() {
  const { supabase, user } = await getCurrentUser();
  // proxy.ts でも確かめているが、念のためここでも確かめる（多層の防御）
  if (!supabase || !user) redirect("/login");
  const { data } = await supabase.from("profiles").select("display_name").eq("user_id", user.id).maybeSingle();
  const displayName = (data?.display_name as string | null | undefined) ?? null;
  const { plannedTime, records, openRecordId } = await loadBath(supabase, user.id);
  return (
    <main className="simple-page">
      <h1>{displayName ? `${displayName} さん、こんにちは` : "ようこそ"}</h1>
      <p>開発中の画面です。ゲームの中身は、これから作ります。</p>
      <BathPanel plannedTime={plannedTime} openRecordId={openRecordId} />
      <section className="section" aria-labelledby="bath-history-heading">
        <h2 id="bath-history-heading">入浴の記録</h2>
        {records.length === 0 ? (
          <p>まだ記録はありません。</p>
        ) : (
          <ul>
            {records.map((r) => (
              <li key={String(r.id)}>
                {formatRecordTime(r.started_at, r.time_zone)} 開始（{formatDelay(computeDelayMinutes(r.planned_at, r.started_at))}）
                {r.finished_at ? ` ・ ${formatRecordTime(r.finished_at, r.time_zone)} 完了` : ""}
              </li>
            ))}
          </ul>
        )}
        <p>記録は自己申告です。</p>
      </section>
      <ProfileForm current={displayName} />
      <form method="post" action="/auth/logout" className="section">
        <button type="submit">ログアウト</button>
      </form>
    </main>
  );
}
