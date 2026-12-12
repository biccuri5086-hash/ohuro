import { StatusBar } from "expo-status-bar";
import { StyleSheet, Text, View } from "react-native";

// アプリの土台（Issue #135）。画面はまだ作らない。
// 写真チェック・ログイン・入浴の記録は、それぞれ Issue #136・#137・#138 で作る。
export default function App() {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>おふろクエスト</Text>
      <Text style={styles.note}>開発中のアプリです</Text>
      <StatusBar style="auto" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#fff",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  title: { fontSize: 24, fontWeight: "bold" },
  note: { fontSize: 14, color: "#555" },
});
