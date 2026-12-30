import { useRef, useState } from "react";
import { ScrollView, StyleSheet, Text } from "react-native";
import type { ReminderStatus } from "../shared/localReminders";
import { REMINDER_WINDOW_DAYS } from "../../../src/lib/app/reminder-plan";
import { Button } from "./LoginScreen";

const messages: Record<ReminderStatus, string> = {
  off: "通知はオフです。",
  scheduled: "入浴予定に合わせて通知します。",
  "no-plan": "入浴予定が未設定のため、通知は予約していません。",
  denied: "端末の通知が許可されていません。通知なしでもお使いいただけます。",
  unavailable: "通知の状態を確認できませんでした。もう一度設定してください。",
};

export function SettingsScreen({ status, onEnable, onDisable, onLogout }: {
  status: ReminderStatus | null;
  onEnable: () => Promise<void>;
  onDisable: () => Promise<void>;
  onLogout: () => Promise<void>;
}) {
  const logoutInFlight = useRef(false);
  const [loggingOut, setLoggingOut] = useState(false);
  async function logout() {
    if (logoutInFlight.current) return;
    logoutInFlight.current = true;
    setLoggingOut(true);
    try { await onLogout(); } finally {
      logoutInFlight.current = false;
      setLoggingOut(false);
    }
  }
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>設定</Text>
      <Text style={styles.note}>試作画面</Text>
      <Text style={styles.subtitle}>入浴予定の通知（端末内）</Text>
      <Text accessibilityLiveRegion="polite">{status ? messages[status] : "確認中…"}</Text>
      <Text style={styles.note}>1日1回まで、今後 {REMINDER_WINDOW_DAYS} 日分（仮）の通知をアプリを開くたびに更新します。必要に応じてオフにできます。</Text>
      <Button label="通知をオンにする" disabled={status === null || loggingOut} onPress={() => void onEnable()} />
      <Button label="通知をオフにする" disabled={status === null || loggingOut} onPress={() => void onDisable()} />
      <Button label="ログアウト" disabled={status === null || loggingOut} onPress={() => void logout()} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 12, backgroundColor: "#fff" },
  title: { fontSize: 24, fontWeight: "bold" },
  subtitle: { fontSize: 18, fontWeight: "bold" },
  note: { color: "#555", lineHeight: 21 },
});
