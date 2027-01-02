import type { Session } from "@supabase/supabase-js";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, BackHandler, Platform, Pressable, SafeAreaView, StatusBar as NativeStatusBar, StyleSheet, Text, View } from "react-native";
import { createLatestOnly } from "../src/lib/app/reminder-queue";
import { supabase } from "./src/auth/client";
import { cleanUpLeftovers } from "./src/photo/leftovers";
import { SettingsScreen } from "./src/screens/SettingsScreen";
import { updateReminders, type ReminderStatus } from "./src/shared/localReminders";
import { BathScreen } from "./src/screens/BathScreen";
import { GachaScreen } from "./src/screens/GachaScreen";
import { LoginScreen } from "./src/screens/LoginScreen";
import { PetsScreen } from "./src/screens/PetsScreen";
import { ProfileScreen } from "./src/screens/ProfileScreen";
import { RoomScreen } from "./src/screens/RoomScreen";
import { ShopScreen } from "./src/screens/ShopScreen";
import { useRoomOrientation } from "./src/shared/useRoomOrientation";

// アプリの入口（Issue #135・#137・#138）。ログインしていなければログインの画面だけを出す（ゲームの画面に入れない）。
// ログイン後は「おふろ」（入浴の記録。最初に出す）・「お湯わらし」（育成と編成。Issue #288）・「お店」（家具をコインで買う。Issue #300）・「ガチャ」（Issue #398）・「プロフィール」「設定」を切り替える。「部屋」（Issue #395）は横向きの全画面で、「もどる」で前の画面に戻る。任意の写真チェック（Issue #136）の入口は「おふろ」の中にある。
type Tab = "bath" | "pets" | "room" | "shop" | "gacha" | "profile" | "settings";

// 通知の予約を取り消すのは、明示のログアウト・通知オフと SIGNED_OUT だけ（session が null なだけでは、圏外などで未確定）。
// 起動中の SIGNED_OUT（更新トークンの失効など）を受け取り損ねないよう、画面より先にここで購読する。
supabase?.auth.onAuthStateChange((event) => {
  if (event === "SIGNED_OUT") void updateReminders(supabase, null, undefined, undefined, undefined, true);
});

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(supabase !== null);
  const [tab, setTab] = useState<Tab>("bath");
  const previousTab = useRef<Exclude<Tab, "room">>("bath");
  const inRoom = !loading && !!session && tab === "room";
  useRoomOrientation(inRoom);

  // Android の戻る操作は、部屋を閉じて前の画面に戻る
  useEffect(() => {
    if (tab !== "room") previousTab.current = tab;
    if (!inRoom || Platform.OS !== "android") return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      setTab(previousTab.current);
      return true;
    });
    return () => back.remove();
  }, [inRoom, tab]);

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      // ログアウトの後は「おふろ」に戻す（次にログインした人にも、入浴の画面を最初に出す）
      if (!next) setTab("bath");
    });
    return () => data.subscription.unsubscribe();
  }, []);

  // ログインしていないときも、前回の途中で残った写真の一時ファイルを消す（ログイン中は「おふろ」の画面が消す）
  const signedOut = !loading && !session;
  useEffect(() => {
    if (signedOut) void cleanUpLeftovers();
  }, [signedOut]);

  const userId = session?.user.id ?? null;
  const [reminderStatus, setReminderStatus] = useState<ReminderStatus | null>(null);
  const [showReminderStatus] = useState(() => createLatestOnly<ReminderStatus>(setReminderStatus));
  const refreshReminders = useCallback(async (enabled?: boolean, confirmedPlan?: string | null, bathDate?: string) => {
    if (loading) return;
    await showReminderStatus(() => updateReminders(supabase, userId, enabled, confirmedPlan, bathDate));
  }, [loading, userId, showReminderStatus]);

  // 入浴を始めた日の通知を止める（おふろの画面が今日の記録を読んだとき）
  const onBathRecorded = useCallback((bathDate: string) => refreshReminders(undefined, undefined, bathDate), [refreshReminders]);

  useEffect(() => {
    void refreshReminders();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void refreshReminders();
    });
    return () => subscription.remove();
  }, [refreshReminders]);

  async function logout() {
    await refreshReminders(false);
    await supabase?.auth.signOut({ scope: "local" });
  }

  let body;
  if (!supabase) {
    body = (
      <View style={styles.center}>
        <Text style={styles.title}>おふろクエスト</Text>
        <Text style={styles.note}>開発中のアプリです（ログインの準備中）</Text>
      </View>
    );
  } else if (loading) {
    body = (
      <View style={styles.center}>
        <ActivityIndicator />
      </View>
    );
  } else if (!session) {
    body = <LoginScreen supabase={supabase} />;
  } else if (tab === "room") {
    body = (
      <SafeAreaView style={styles.room}>
        <RoomScreen key={session.user.id} supabase={supabase} session={session} onBack={() => setTab(previousTab.current)} />
      </SafeAreaView>
    );
  } else {
    body = (
      <SafeAreaView style={styles.fill}>
        <View style={styles.tabs} accessibilityRole="tablist">
          <TabButton label="おふろ" selected={tab === "bath"} onPress={() => setTab("bath")} />
          <TabButton label="お湯わらし" selected={tab === "pets"} onPress={() => setTab("pets")} />
          <TabButton label="部屋" selected={false} onPress={() => setTab("room")} />
          <TabButton label="お店" selected={tab === "shop"} onPress={() => setTab("shop")} />
          <TabButton label="ガチャ" selected={tab === "gacha"} onPress={() => setTab("gacha")} />
          <TabButton label="プロフィール" selected={tab === "profile"} onPress={() => setTab("profile")} />
          <TabButton label="設定" selected={tab === "settings"} onPress={() => setTab("settings")} />
        </View>
        {tab === "bath" ? (
          <BathScreen supabase={supabase} session={session} onPlanChanged={(plan) => refreshReminders(undefined, plan)} onBathRecorded={onBathRecorded} />
        ) : tab === "pets" ? (
          <PetsScreen key={session.user.id} supabase={supabase} session={session} />
        ) : tab === "shop" ? (
          <ShopScreen key={session.user.id} supabase={supabase} session={session} />
        ) : tab === "gacha" ? (
          <GachaScreen key={session.user.id} supabase={supabase} session={session} />
        ) : tab === "settings" ? (
          <SettingsScreen status={reminderStatus} onEnable={() => refreshReminders(true)} onDisable={() => refreshReminders(false)} onLogout={logout} />
        ) : (
          <ProfileScreen supabase={supabase} session={session} beforeLogout={() => refreshReminders(false)} />
        )}
      </SafeAreaView>
    );
  }

  return (
    <>
      {body}
      <StatusBar style="auto" hidden={inRoom} />
    </>
  );
}

function TabButton({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityState={{ selected }}
      style={[styles.tab, selected && styles.tabSelected]}
    >
      <Text style={[styles.tabText, selected && styles.tabTextSelected]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // SafeAreaView は iPhone だけで効く。Android は画面の端まで描くため、上のタブが時計の表示に重ならないよう空ける
  fill: { flex: 1, backgroundColor: "#fff", paddingTop: Platform.OS === "android" ? (NativeStatusBar.currentHeight ?? 0) : 0 },
  // 部屋は時計の表示を隠して、画面の高さを使う
  room: { flex: 1, backgroundColor: "#fff" },
  tabs: { flexDirection: "row", borderBottomWidth: 1, borderColor: "#ddd" },
  // 幅は文字の長さに合わせて分ける（同じ幅にすると「プロフィール」が入りきらない）
  tab: { flexGrow: 1, flexShrink: 1, alignItems: "center", paddingVertical: 14, paddingHorizontal: 2, minHeight: 48 },
  tabSelected: { borderBottomWidth: 3, borderColor: "#d9633b" },
  tabText: { fontSize: 13, color: "#555", textAlign: "center" },
  tabTextSelected: { color: "#222", fontWeight: "bold" },
  center: { flex: 1, backgroundColor: "#fff", alignItems: "center", justifyContent: "center", gap: 8 },
  title: { fontSize: 24, fontWeight: "bold" },
  note: { fontSize: 14, color: "#555" },
});
