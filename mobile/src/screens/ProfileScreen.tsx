// プロフィールの画面（Issue #137）。表示名（1〜20 文字）を変えられる。ログアウトできる。
// 読み書きは利用者の JWT で行い、RLS で本人の行だけになる（public.profiles。表示名だけ更新できる）。
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { DISPLAY_NAME_MAX, normalizeDisplayName } from "../shared/app";
import { Button } from "./LoginScreen";

export function ProfileScreen({ supabase, session, beforeLogout }: { supabase: SupabaseClient; session: Session; beforeLogout?: () => Promise<void> }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // 初期読み込みが終わるまで入力と保存を止める（遅い応答が入力中・保存後の表示名を上書きしないため）
  const [loaded, setLoaded] = useState(false);
  // 読み込みに失敗したら、今の表示名が分からないまま上書きしないよう、入力と保存を止めて「再読み込み」を出す
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // ログアウトは保存の通信中でも押せる（二重には実行しない）
  const logoutInFlight = useRef(false);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    let active = true;
    supabase
      .from("profiles")
      .select("display_name")
      .eq("user_id", session.user.id)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          setMessage("プロフィールを読み込めませんでした。");
          setLoadFailed(true);
          return;
        }
        setName((data?.display_name as string | null) ?? "");
        setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [supabase, session.user.id, attempt]);

  function reload() {
    setMessage(null);
    setLoadFailed(false);
    setAttempt((n) => n + 1);
  }

  async function save() {
    if (!loaded) return;
    const normalized = normalizeDisplayName(name);
    if (!normalized) {
      setMessage(`表示名は 1〜${DISPLAY_NAME_MAX} 文字で入れてください。`);
      return;
    }
    setBusy(true);
    const { error } = await supabase.from("profiles").update({ display_name: normalized }).eq("user_id", session.user.id);
    setBusy(false);
    setMessage(error ? "保存できませんでした。" : "保存しました。");
    if (!error) setName(normalized);
  }

  async function logout() {
    if (logoutInFlight.current) return;
    logoutInFlight.current = true;
    setLoggingOut(true);
    try {
      // この端末のログイン状態だけを消す（ほかの端末はログインしたまま）
      await beforeLogout?.();
      await supabase.auth.signOut({ scope: "local" });
    } finally {
      logoutInFlight.current = false;
      setLoggingOut(false);
    }
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title}>プロフィール</Text>
      <Text style={styles.label}>表示名（{DISPLAY_NAME_MAX} 文字まで）</Text>
      <TextInput style={styles.input} value={name} onChangeText={setName} accessibilityLabel="表示名" editable={loaded && !busy} />
      <Button label="保存する" onPress={save} disabled={!loaded || busy} />
      {message && (
        <Text style={styles.message} accessibilityLiveRegion="polite">
          {message}
        </Text>
      )}
      {loadFailed && <Button label="再読み込み" onPress={reload} />}
      <Button label="ログアウト" onPress={logout} disabled={loggingOut} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 24, justifyContent: "center", gap: 12, backgroundColor: "#fff" },
  title: { fontSize: 24, fontWeight: "bold" },
  label: { fontSize: 14, color: "#333" },
  input: { borderWidth: 1, borderColor: "#999", borderRadius: 8, padding: 12, fontSize: 16, minHeight: 48 },
  message: { fontSize: 14, color: "#333" },
});
