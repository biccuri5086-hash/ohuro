import type { Session } from "@supabase/supabase-js";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { supabase } from "./src/auth/client";
import { LoginScreen } from "./src/screens/LoginScreen";
import { ProfileScreen } from "./src/screens/ProfileScreen";

// アプリの入口（Issue #135・#137）。ログインしていなければログインの画面だけを出す（ゲームの画面に入れない）。
// 入浴の記録・写真チェックは、それぞれ Issue #138・#136 で作る。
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
    body = <ProfileScreen supabase={supabase} session={session} />;
  }

  return (
    <>
      {body}
      <StatusBar style="auto" />
    </>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, backgroundColor: "#fff", alignItems: "center", justifyContent: "center", gap: 8 },
  title: { fontSize: 24, fontWeight: "bold" },
  note: { fontSize: 14, color: "#555" },
});
