import type { Session } from "@supabase/supabase-js";
import { StatusBar } from "expo-status-bar";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, BackHandler, Platform, Pressable, SafeAreaView, StatusBar as NativeStatusBar, StyleSheet, Text, View } from "react-native";
import { supabase } from "./src/auth/client";
import { cleanUpLeftovers } from "./src/photo/leftovers";
import { BathScreen } from "./src/screens/BathScreen";
import { GachaScreen } from "./src/screens/GachaScreen";
import { LoginScreen } from "./src/screens/LoginScreen";
import { PetsScreen } from "./src/screens/PetsScreen";
import { ProfileScreen } from "./src/screens/ProfileScreen";
import { RoomScreen } from "./src/screens/RoomScreen";
import { ShopScreen } from "./src/screens/ShopScreen";
import { useRoomOrientation } from "./src/shared/useRoomOrientation";

// アプリの入口（Issue #135・#137・#138）。ログインしていなければログインの画面だけを出す（ゲームの画面に入れない）。
// ログイン後は「おふろ」（入浴の記録。最初に出す）・「お湯わらし」（育成と編成。Issue #288）・「お店」（家具をコインで買う。Issue #300）・「ガチャ」（Issue #398）・「プロフィール」を切り替える。「部屋」（Issue #395）は横向きの全画面で、「もどる」で前の画面に戻る。任意の写真チェック（Issue #136）の入口は「おふろ」の中にある。
type Tab = "bath" | "pets" | "room" | "shop" | "gacha" | "profile";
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
        </View>
        {tab === "bath" ? (
          <BathScreen supabase={supabase} session={session} />
        ) : tab === "pets" ? (
          <PetsScreen key={session.user.id} supabase={supabase} session={session} />
        ) : tab === "shop" ? (
          <ShopScreen key={session.user.id} supabase={supabase} session={session} />
        ) : tab === "gacha" ? (
          <GachaScreen key={session.user.id} supabase={supabase} session={session} />
        ) : (
          <ProfileScreen supabase={supabase} session={session} />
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
  // 幅は文字の長さに合わせて分ける（6 つを同じ幅にすると「プロフィール」が入りきらない）
  tab: { flexGrow: 1, flexShrink: 1, alignItems: "center", paddingVertical: 14, paddingHorizontal: 4, minHeight: 48 },
  tabSelected: { borderBottomWidth: 3, borderColor: "#d9633b" },
  tabText: { fontSize: 14, color: "#555", textAlign: "center" },
  tabTextSelected: { color: "#222", fontWeight: "bold" },
  center: { flex: 1, backgroundColor: "#fff", alignItems: "center", justifyContent: "center", gap: 8 },
  title: { fontSize: 24, fontWeight: "bold" },
  note: { fontSize: 14, color: "#555" },
});
