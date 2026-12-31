// 入浴予定時刻の設定と、入浴開始・完了の記録、記録の一覧（Issue #138・#119）。
//  - 読み書きは利用者の JWT で行い、RLS で本人の行だけになる。書き込みは DB の関数（set_bath_plan・record_bath_start・record_bath_finish）だけ
//  - 時刻は DB（サーバー）の now() で決める。アプリから時刻は送らない（送るのは時間帯の名前だけ）
//  - 入浴の直前に長い演出や選択を求めない（GAME_DESIGN.md 1 章）。開始・完了は 1 回押すだけ
//  - 遅延の表示で責める言い方をしない（formatDelay）
//  - コインは完了の記録と同時に DB が付ける（Issue #271）。アプリは本人の残高と台帳を読んで表示するだけで、量を決めない・送らない
//  - 編成の子の経験値も同じ（Issue #288）。その記録に付いた履歴の行があるときだけ「入りました」と出す
//  - プレイヤーレベルのごほうびも DB が完了と同時に渡す（Issue #318）。この画面で完了した記録で渡った分だけを出し、入浴の前には出さない
//  - 時間通りボーナス（Issue #344・D-337-1）は、完了した記録の台帳に理由 on_time_bonus の行があるときだけ、もらったコインの文の内訳
//    「（うち時間通りボーナス N）」として量を出す（合計と別の行にしない）。付かない日は内訳を出さない
//  - 月のスタンプカード（Issue #344・D-337-2）は、DB の my_monthly_stamp_card の結果の「今月 N 回」と、届いた節目とその量だけを出す
//    （急がせる表示・届いていない節目の量は出さない）。入浴日（朝 4 時区切り）が変わったら読み直す
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import {
  BATH_HISTORY_LIMIT,
  DEFAULT_TIME_ZONE,
  computeDelayMinutes,
  earnedCoinsMessageFromLedger,
  earnedExpMessage,
  earnedLevelRewardMessage,
  findOpenRecord,
  formatCoins,
  formatDelay,
  formatPlannedTime,
  formatRecordTime,
  normalizeTimeZone,
  parseCoinValue,
  parsePlannedTime,
} from "../shared/app";
import {
  REWARD_TEXT,
  monthlyStampLines,
  parseMonthlyStampCard,
  type MonthlyStampCard,
} from "../shared/rewards";
import { cleanUpLeftovers } from "../photo/leftovers";
import { TowelPhotoEntry } from "../photo/TowelPhotoEntry";
import { usePhotoDay } from "../photo/usePhotoDay";
import { Button } from "./LoginScreen";
import { usePhotoBonus } from "./usePhotoBonus";

type BathRecordRow = {
  id: number | string;
  bath_date: string;
  time_zone: string;
  planned_at: string | null;
  started_at: string;
  finished_at: string | null;
};

/** 端末の時間帯の名前（例: Asia/Tokyo）。時刻そのものは送らない */
function deviceTimeZone(): string {
  try {
    return normalizeTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}

export function BathScreen({ supabase, session, onPlanChanged, onBathRecorded }: { supabase: SupabaseClient; session: Session; onPlanChanged?: (plan: string | null) => Promise<void>; onBathRecorded?: (bathDate: string) => Promise<void> }) {
  const userId = session.user.id;
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [plannedTime, setPlannedTime] = useState<string | null>(null);
  const [timeInput, setTimeInput] = useState("");
  const [records, setRecords] = useState<BathRecordRow[]>([]);
  // 読み込みに失敗したら、画面が古いことを示して「再読み込み」を出す（書き込みの成功を読み込みの失敗で隠さない）
  const [loadFailed, setLoadFailed] = useState(false);
  // 「入浴中」の判定は表示のためだけに端末の時計を使う（完了を記録できるかは DB が決める）
  const openRecord = findOpenRecord(records, Date.now());
  // 写真チェックに通ったことを、入浴中の記録に付ける（任意。失敗しても入浴の操作は妨げない。#284）
  const photo = usePhotoBonus(supabase, userId, openRecord);

  // コインの表示。入浴の記録とは別に読み、遅れても失敗しても開始・完了を止めない
  const [balance, setBalance] = useState<number | null>(null);
  const [earnedMessage, setEarnedMessage] = useState<string | null>(null);
  const [coinsFailed, setCoinsFailed] = useState(false);
  const finishedRecordId = useRef<string | null>(null); // この画面で完了を記録した入浴（もらったコインを台帳から読む対象）
  const coinsRequest = useRef(0);

  const loadCoins = useCallback(async () => {
    const request = ++coinsRequest.current;
    const recordId = finishedRecordId.current;
    const [total, earned] = await Promise.all([
      supabase.rpc("my_coin_balance"),
      recordId === null
        ? null
        : supabase.from("coin_ledger").select("amount, reason").eq("user_id", userId).eq("bath_record_id", recordId),
    ]);
    if (request !== coinsRequest.current) return; // 後から始めた読み込みを、遅い応答で上書きしない
    const nextBalance = total.error ? null : parseCoinValue(total.data);
    setBalance(nextBalance);
    // 入浴のコイン・撮影ボーナス（#284）・時間通りボーナス（#344）は台帳の別の行。合計の文の内訳として出す
    const nextEarned = earned && !earned.error ? earnedCoinsMessageFromLedger(earned.data ?? []) : null;
    setEarnedMessage(nextEarned);
    setCoinsFailed(nextBalance === null || (earned !== null && nextEarned === null));
  }, [supabase, userId]);

  // もらった経験値の表示。コインと同じく、遅れても失敗しても入浴の操作を止めない
  const [expMessage, setExpMessage] = useState<string | null>(null);
  const expRequest = useRef(0);

  const loadExp = useCallback(async () => {
    const request = ++expRequest.current;
    const recordId = finishedRecordId.current;
    if (recordId === null) return setExpMessage(null);
    const { data: entry, error } = await supabase
      .from("pet_exp_ledger")
      .select("amount, item_ids")
      .eq("user_id", userId)
      .eq("bath_record_id", recordId)
      .maybeSingle();
    // 名前が読めなくても、経験値が付いたことは伝える
    const items = entry ? await supabase.from("items").select("id, name").in("id", entry.item_ids) : null;
    if (request !== expRequest.current) return;
    const names = new Map((items?.data ?? []).map((i) => [String(i.id), String(i.name)]));
    setExpMessage(
      error ? "経験値の表示を更新できませんでした。「お湯わらし」の画面で確かめられます。" : earnedExpMessage(entry, names),
    );
  }, [supabase, userId]);

  // レベルが上がったときのごほうびの表示。上がらなかった入浴では何も出さない
  const [rewardMessage, setRewardMessage] = useState<string | null>(null);
  const rewardRequest = useRef(0);

  const loadReward = useCallback(async () => {
    const request = ++rewardRequest.current;
    const recordId = finishedRecordId.current;
    if (recordId === null) return setRewardMessage(null);
    const { data, error } = await supabase
      .from("player_level_rewards")
      .select("level, coins, yunohana")
      .eq("user_id", userId)
      .eq("bath_record_id", recordId);
    if (request !== rewardRequest.current) return;
    setRewardMessage(error ? "レベルのごほうびの表示を更新できませんでした。" : earnedLevelRewardMessage(data ?? []));
  }, [supabase, userId]);

  // 月のスタンプカード。コインと同じく、遅れても失敗しても入浴の操作を止めない
  const [stampCard, setStampCard] = useState<MonthlyStampCard | null>(null);
  const [stampFailed, setStampFailed] = useState(false);
  const stampRequest = useRef(0);

  const loadStamp = useCallback(async () => {
    const request = ++stampRequest.current;
    const { data, error } = await supabase.rpc("my_monthly_stamp_card");
    if (request !== stampRequest.current) return;
    const card = error ? null : parseMonthlyStampCard(data);
    setStampCard(card);
    setStampFailed(card === null);
  }, [supabase]);

  // 読み込みの順番。書き込みの前や、より新しい読み込みの前に始めた読み込みの結果は、遅れて届いても画面に反映しない
  const generation = useRef(0);
  const writing = useRef(false);

  const load = useCallback(async () => {
    void loadCoins(); // 待たない（コインの読み込みで、入浴の操作を遅らせない）
    void loadExp();
    void loadReward();
    void loadStamp();
    const current = ++generation.current;
    const [plan, recs] = await Promise.all([
      supabase.from("bath_plans").select("planned_time").eq("user_id", userId).maybeSingle(),
      supabase
        .from("bath_records")
        .select("id, bath_date, time_zone, planned_at, started_at, finished_at")
        .eq("user_id", userId)
        .order("started_at", { ascending: false })
        .limit(BATH_HISTORY_LIMIT),
    ]);
    const latest = current === generation.current;
    if (plan.error || recs.error) {
      if (latest) setLoadFailed(true);
      return null;
    }
    const planned = formatPlannedTime(plan.data?.planned_time as string | undefined);
    const rows = (recs.data ?? []) as BathRecordRow[];
    if (latest) {
      setLoadFailed(false);
      setPlannedTime(planned);
      setRecords(rows);
    }
    return { planned, rows };
  }, [supabase, userId, loadCoins, loadExp, loadReward, loadStamp]);

  useEffect(() => {
    let active = true;
    load().then((result) => {
      if (!active) return;
      // 初期読み込みが終わるまで入力を止め、遅い応答が入力中の予定時刻を上書きしないようにする（#142 の指摘と同じ考え方）
      if (result) setTimeInput(result.planned ?? "");
      else setMessage("記録を読み込めませんでした。");
      setLoaded(true);
    });
    return () => {
      active = false;
    };
  }, [load]);

  // アプリに戻ったときに読み直す。開いたままの古い画面に「入浴中」が残り、次の入浴を始められなくなるのを防ぐ。
  // 入力中の予定時刻は上書きしない（load は入力欄を変えない）
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      // 書き込みの途中なら任せる（書き込みの後にも読み直すため）
      if (state === "active" && !writing.current) void load();
    });
    return () => sub.remove();
  }, [load]);

  async function run(action: () => Promise<string>) {
    if (!loaded || busy) return;
    setBusy(true);
    writing.current = true;
    generation.current++;
    try {
      setMessage(await action());
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  /** 書き込みの後に読み直す。読み直しに失敗したら、書き込みは済んだことと、画面が古いことの両方を伝える */
  async function reloadAfterWrite(done: string): Promise<string> {
    return (await load()) ? done : `${done}ただし、画面を更新できませんでした。「再読み込み」を押してください。`;
  }

  const reload = () =>
    run(async () => ((await load()) ? "最新の記録を読み込みました。" : "記録を読み込めませんでした。"));

  const savePlan = () =>
    run(async () => {
      const time = parsePlannedTime(timeInput);
      if (time === null) return "時刻を 00:00〜23:59 の形で入れてください。";
      const { error } = await supabase.rpc("set_bath_plan", { p_planned_time: time, p_time_zone: deviceTimeZone() });
      if (error) return "保存できませんでした。もう一度お試しください。";
      setPlannedTime(time);
      setTimeInput(time);
      void onPlanChanged?.(time);
      return reloadAfterWrite("予定時刻を保存しました。");
    });

  const clearPlan = () =>
    run(async () => {
      const { error } = await supabase.from("bath_plans").delete().eq("user_id", userId);
      if (error) return "消せませんでした。もう一度お試しください。";
      setPlannedTime(null);
      setTimeInput("");
      void onPlanChanged?.(null);
      return reloadAfterWrite("予定時刻を消しました。");
    });

  const startBath = () =>
    run(async () => {
      const knownIds = new Set(records.map((r) => String(r.id)));
      const { data, error } = await supabase
        .rpc("record_bath_start", { p_time_zone: deviceTimeZone() })
        .select("id, bath_date, time_zone, planned_at, started_at, finished_at")
        .single();
      if (error || !data) return "記録できませんでした。もう一度お試しください。";
      const row = data as BathRecordRow;
      // 同じ入浴日の記録がすでにあれば、DB は既存の記録を返す（開始時刻は変わらない）。端末の時計は使わずに判定する
      const already = knownIds.has(String(row.id));
      // 読み直しに失敗しても完了ボタンを出せるよう、DB が返した記録をすぐ画面に反映する
      if (!already) setRecords((prev) => [row, ...prev]);
      // 前の入浴の「もらったコイン（時間通りボーナスの内訳を含む）」「もらった経験値」「ごほうび」を残さない
      finishedRecordId.current = null;
      setEarnedMessage(null);
      setExpMessage(null);
      setRewardMessage(null);
      return reloadAfterWrite(already ? "この入浴日の開始は、もう記録されています。" : "入浴の開始を記録しました。");
    });

  const finishBath = (recordId: number | string) =>
    run(async () => {
      await photo.settle();
      const { data, error } = await supabase
        .rpc("record_bath_finish", { p_record_id: String(recordId) })
        .select("id, bath_date, time_zone, planned_at, started_at, finished_at")
        .single();
      if (error || !data) {
        await load();
        return "記録できませんでした。もう一度お試しください。";
      }
      const row = data as BathRecordRow;
      setRecords((prev) => prev.map((r) => (String(r.id) === String(row.id) ? row : r)));
      finishedRecordId.current = String(row.id);
      return reloadAfterWrite("おふろから出たことを記録しました。");
    });

  const disabled = !loaded || busy;
  // タオルの写真（任意）は入浴前だけ。入浴中と、今日の入浴を記録した後は入口を出さない（#136）
  const today = usePhotoDay();
  const canTakePhoto = loaded && !openRecord && !records.some((r) => r.bath_date === today);
  // 今日の入浴を始めていたら（この画面で開始・読み込んだ記録）、今日の予定の通知を止める（#186）
  const bathedToday = records.some((r) => r.bath_date === today);
  useEffect(() => {
    if (bathedToday) void onBathRecorded?.(today);
  }, [bathedToday, today, onBathRecorded]);
  // 入口を出さないときも、前回の途中で残った写真の一時ファイルを消す（入口を出すときは、入口が消す）
  useEffect(() => {
    if (loaded && !canTakePhoto) void cleanUpLeftovers();
  }, [loaded, canTakePhoto]);
  // 入浴日（朝 4 時区切り）が変わったら、スタンプカードを読み直す（開いたままの画面に前の月・前の日の回数を残さない）。
  // 最初の表示の分は load が読むので、ここでは日付が変わったときだけ読む
  const stampDay = useRef(today);
  useEffect(() => {
    if (stampDay.current === today) return;
    stampDay.current = today;
    void loadStamp();
  }, [today, loadStamp]);

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Text style={styles.title}>おふろ</Text>

      {openRecord ? (
        <Button label="おふろから出た" onPress={() => finishBath(openRecord.id)} disabled={disabled} />
      ) : (
        <Button label="いまからおふろに入る" onPress={startBath} disabled={disabled} />
      )}

      {message && (
        <Text style={styles.message} accessibilityLiveRegion="polite">
          {message}
        </Text>
      )}
      {loadFailed && <Button label="再読み込み" onPress={reload} disabled={busy} />}

      {earnedMessage && (
        <Text style={styles.message} accessibilityLiveRegion="polite">
          {earnedMessage}
        </Text>
      )}
      {expMessage && (
        <Text style={styles.message} accessibilityLiveRegion="polite">
          {expMessage}
        </Text>
      )}
      {rewardMessage && (
        <Text style={styles.message} accessibilityLiveRegion="polite">
          {rewardMessage}
        </Text>
      )}
      {balance !== null && <Text style={styles.message}>持っているコイン: {formatCoins(balance)}</Text>}
      {coinsFailed && <Text style={styles.note}>コインの表示を更新できませんでした。入浴の記録はそのまま使えます。</Text>}
      {coinsFailed && !loadFailed && <Button label="コインを読み直す" onPress={() => void loadCoins()} disabled={busy} />}
      {stampCard && <StampCard card={stampCard} />}
      {stampFailed && <Text style={styles.note}>{REWARD_TEXT.stampCardFailed}</Text>}
      {stampFailed && !loadFailed && <Button label={REWARD_TEXT.stampCardReload} onPress={() => void loadStamp()} disabled={busy} />}
      {/* key: 日付が変わったら作り直し、前の日の回数・結果・メッセージを残さない */}
      {canTakePhoto && <TowelPhotoEntry key={today} passedBefore={photo.passedToday} onResult={photo.onResult} />}

      <View style={styles.section}>
        <Text style={styles.label}>入浴の予定時刻（例: 21:30）</Text>
        <TextInput
          style={styles.input}
          value={timeInput}
          onChangeText={setTimeInput}
          placeholder="21:30"
          keyboardType="numbers-and-punctuation"
          maxLength={5}
          accessibilityLabel="入浴の予定時刻"
          editable={!disabled}
        />
        <Button label="予定を保存する" onPress={savePlan} disabled={disabled} />
        {plannedTime && <Button label="予定を消す" onPress={clearPlan} disabled={disabled} />}
      </View>

      <View style={styles.section}>
        <Text style={styles.subtitle}>入浴の記録</Text>
        {records.length === 0 ? (
          <Text style={styles.note}>{loaded ? "まだ記録はありません。" : "読み込み中…"}</Text>
        ) : (
          records.map((r) => (
            <Text key={String(r.id)} style={styles.row}>
              {formatRecordTime(r.started_at, r.time_zone)} 開始（{formatDelay(computeDelayMinutes(r.planned_at, r.started_at))}）
              {r.finished_at ? ` ・ ${formatRecordTime(r.finished_at, r.time_zone)} 完了` : ""}
            </Text>
          ))
        )}
        <Text style={styles.note}>記録は自己申告です。</Text>
      </View>
    </ScrollView>
  );
}

/** 月のスタンプカード。「今月 N 回」と届いた節目のスタンプとその量だけを出す（残りの日数・次の節目までの回数・届いていない節目の量は出さない） */
function StampCard({ card }: { card: MonthlyStampCard }) {
  const lines = monthlyStampLines(card);
  return (
    <View style={styles.stampCard} accessible accessibilityLabel={lines.spoken}>
      <Text style={styles.label}>{lines.title}</Text>
      <Text style={styles.message}>{lines.count}</Text>
      {lines.stamps.length > 0 && (
        <View style={styles.stamps}>
          {lines.stamps.map((s) => (
            <Text key={s} style={styles.stamp}>
              {s}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, paddingBottom: 64, gap: 12, backgroundColor: "#fff" },
  title: { fontSize: 24, fontWeight: "bold" },
  subtitle: { fontSize: 18, fontWeight: "bold" },
  section: { gap: 8, marginTop: 16 },
  label: { fontSize: 14, color: "#333" },
  input: { borderWidth: 1, borderColor: "#999", borderRadius: 8, padding: 12, fontSize: 16, minHeight: 48 },
  message: { fontSize: 14, color: "#333" },
  row: { fontSize: 14, color: "#222" },
  note: { fontSize: 12, color: "#555" },
  stampCard: { gap: 4, padding: 12, borderWidth: 1, borderColor: "#ccc", borderRadius: 8 },
  stamps: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  stamp: { fontSize: 14, color: "#222", paddingVertical: 4, paddingHorizontal: 8, borderWidth: 1, borderColor: "#999", borderRadius: 16 },
});
