import type { Session } from "@supabase/supabase-js";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { ActivityIndicator, Platform, ScrollView, StatusBar as NativeStatusBar, Pressable, SafeAreaView, StyleSheet, Text, View } from "react-native";
import { supabase } from "./src/auth/client";
import { BathScreen } from "./src/screens/BathScreen";
import { cleanUpLeftovers } from "./src/photo/leftovers";
import { PetsScreen } from "./src/screens/PetsScreen";
import { ShopScreen } from "./src/screens/ShopScreen";
import { Button, LoginScreen } from "./src/screens/LoginScreen";
import { ProfileScreen } from "./src/screens/ProfileScreen";

const tabs = ["ホーム", "おふろ", "画面一覧"] as const;
const destinations = ["お湯わらし", "お店", "ガチャ", "マイホーム", "図鑑", "設定", "プロフィール"] as const;
type Tab = (typeof tabs)[number] | (typeof destinations)[number];
export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(supabase !== null);

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => data.subscription.unsubscribe();
  }, []);

  const signedOut = !loading && !session;
  useEffect(() => {
    if (signedOut) void cleanUpLeftovers();
  }, [signedOut]);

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
    body = <SignedInScreens key={session.user.id} session={session} />;
  }

  return (
    <>
      {body}
      <StatusBar style="auto" />
    </>
  );
}

function SignedInScreens({ session }: { session: Session }) {
  const [tab, setTab] = useState<Tab>("ホーム");
  if (!supabase) return null;
  return (
    <SafeAreaView style={styles.safeArea}>
      <Text style={styles.prototype}>試作画面</Text>
      <View style={styles.fill}>
        {tab === "ホーム" || tab === "おふろ" ? (
          <BathScreen home={tab === "ホーム"} supabase={supabase} session={session} />
        ) : tab === "画面一覧" ? (
          <ScrollView contentContainerStyle={styles.menu}>
            {destinations.map((label) => <Button key={label} label={label} onPress={() => setTab(label)} />)}
          </ScrollView>
        ) : tab === "お店" ? (
          <ShopScreen supabase={supabase} session={session} />
        ) : tab === "お湯わらし" ? (
          <PetsScreen supabase={supabase} session={session} />
        ) : tab === "プロフィール" ? (
          <ProfileScreen supabase={supabase} session={session} />
        ) : (
          <View style={styles.center}><Text style={styles.title}>{tab}</Text><Text>準備中です</Text></View>
        )}
      </View>
      <View style={styles.tabs} accessibilityRole="tablist">
        {tabs.map((label) => (
          <TabButton key={label} label={label} selected={tab === label || (label === "画面一覧" && tab !== "ホーム" && tab !== "おふろ")} onPress={() => setTab(label)} />
        ))}
      </View>
    </SafeAreaView>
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
  safeArea: { flex: 1, backgroundColor: "#fff", paddingTop: Platform.OS === "android" ? (NativeStatusBar.currentHeight ?? 0) : 0 },
  menu: { padding: 24, gap: 12 },
  fill: { flex: 1, backgroundColor: "#fff" },
  prototype: { paddingHorizontal: 24, paddingVertical: 4, color: "#666" },
  tabs: { flexDirection: "row", borderBottomWidth: 1, borderColor: "#ddd" },
  tab: { flex: 1, alignItems: "center", paddingVertical: 14, minHeight: 48 },
  tabSelected: { borderBottomWidth: 3, borderColor: "#d9633b" },
  tabText: { fontSize: 16, color: "#555" },
  tabTextSelected: { color: "#222", fontWeight: "bold" },
  center: { flex: 1, backgroundColor: "#fff", alignItems: "center", justifyContent: "center", gap: 8 },
  title: { fontSize: 24, fontWeight: "bold" },
  note: { fontSize: 14, color: "#555" },
});
