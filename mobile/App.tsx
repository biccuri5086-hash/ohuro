import type { Session } from "@supabase/supabase-js";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, AppState, Pressable, SafeAreaView, StyleSheet, Text, View } from "react-native";
import { supabase } from "./src/auth/client";
import { SettingsScreen } from "./src/screens/SettingsScreen";
import { updateReminders, type ReminderStatus } from "./src/shared/localReminders";
import { BathScreen } from "./src/screens/BathScreen";
import { LoginScreen } from "./src/screens/LoginScreen";
import { ProfileScreen } from "./src/screens/ProfileScreen";

// アプリの入口（Issue #135・#137・#138）。ログインしていなければログインの画面だけを出す（ゲームの画面に入れない）。
// ログイン後は「おふろ」（入浴の記録。最初に出す）と「プロフィール」を切り替える。写真チェックは Issue #136 で作る。
type Tab = "bath" | "profile" | "settings";
export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(supabase !== null);
  const [tab, setTab] = useState<Tab>("bath");

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => data.subscription.unsubscribe();
  }, []);

  const userId = session?.user.id ?? null;
  const [reminderStatus, setReminderStatus] = useState<ReminderStatus | null>(null);
  const refreshReminders = useCallback(async (enabled?: boolean, confirmedPlan?: string | null) => {
    if (loading) return;
    setReminderStatus(null);
    setReminderStatus(await updateReminders(supabase, userId, enabled, confirmedPlan));
  }, [loading, userId]);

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
  } else {
    body = (
      <SafeAreaView style={styles.fill}>
        <View style={styles.tabs} accessibilityRole="tablist">
          <TabButton label="おふろ" selected={tab === "bath"} onPress={() => setTab("bath")} />
          <TabButton label="設定" selected={tab === "settings"} onPress={() => setTab("settings")} />
          <TabButton label="プロフィール" selected={tab === "profile"} onPress={() => setTab("profile")} />
        </View>
        {tab === "bath" ? (
          <BathScreen supabase={supabase} session={session} onPlanChanged={(plan) => refreshReminders(undefined, plan)} />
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
      <StatusBar style="auto" />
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
  fill: { flex: 1, backgroundColor: "#fff" },
  tabs: { flexDirection: "row", borderBottomWidth: 1, borderColor: "#ddd" },
  tab: { flex: 1, alignItems: "center", paddingVertical: 14, minHeight: 48 },
  tabSelected: { borderBottomWidth: 3, borderColor: "#d9633b" },
  tabText: { fontSize: 16, color: "#555" },
  tabTextSelected: { color: "#222", fontWeight: "bold" },
  center: { flex: 1, backgroundColor: "#fff", alignItems: "center", justifyContent: "center", gap: 8 },
  title: { fontSize: 24, fontWeight: "bold" },
  note: { fontSize: 14, color: "#555" },
});
