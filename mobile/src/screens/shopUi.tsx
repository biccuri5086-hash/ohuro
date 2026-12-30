// お店の 2 つの画面（家具・素材）で共有する部品（Issue #309 で ShopScreen から分けた）
import { Pressable, StyleSheet, Text } from "react-native";

/** 塗りつぶし（primary）は、確認の表示の中だけで使う。一覧の「買う」は枠線にして目立たせない */
export function Button({
  label,
  spokenPrefix,
  primary = false,
  onPress,
  disabled,
}: {
  label: string;
  spokenPrefix?: string;
  primary?: boolean;
  onPress: () => void;
  disabled: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      accessibilityLabel={spokenPrefix ? `${spokenPrefix}、${label}` : label}
      style={({ pressed }) => [styles.button, primary && styles.primary, disabled && styles.disabled, pressed && styles.pressed]}
    >
      <Text style={[styles.text, styles.bold, primary && styles.primaryText, disabled && styles.disabledText]}>{label}</Text>
    </Pressable>
  );
}

export const styles = StyleSheet.create({
  container: { padding: 24, paddingBottom: 64, gap: 12, backgroundColor: "#fff" },
  title: { fontSize: 24, fontWeight: "bold" },
  text: { fontSize: 16, color: "#222" },
  note: { fontSize: 14, color: "#555" },
  bold: { fontWeight: "bold" },
  card: { gap: 8, padding: 12, borderWidth: 1, borderColor: "#999", borderRadius: 12 },
  // 文字を大きくして横に入りきらないときは、絵の下に折り返す
  header: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12 },
  headerText: { flexGrow: 1, flexShrink: 1, flexBasis: 180, gap: 2 },
  art: { width: 96, height: 96 },
  name: { fontSize: 18, fontWeight: "bold", color: "#222" },
  button: { alignItems: "center", justifyContent: "center", minHeight: 48, padding: 12, borderWidth: 1, borderColor: "#222", borderRadius: 8 },
  // 白い文字とのコントラスト比 5.82:1
  primary: { backgroundColor: "#8a5a3c", borderColor: "#8a5a3c" },
  primaryText: { color: "#fff" },
  // 押せないボタンは、色だけでなく点線の枠と理由の文でも分かるようにする
  disabled: { backgroundColor: "#eee", borderColor: "#767676", borderStyle: "dashed" },
  disabledText: { color: "#555" },
  pressed: { opacity: 0.6 },
  backdrop: { flex: 1, justifyContent: "center", padding: 24, backgroundColor: "rgba(0, 0, 0, 0.5)" },
  sheet: { flexGrow: 0, borderRadius: 12, backgroundColor: "#fff" },
  sheetContent: { padding: 20, gap: 12 },
  sheetArt: { alignItems: "center" },
  views: { flexDirection: "row", gap: 8 },
  viewTab: { flex: 1, alignItems: "center", justifyContent: "center", minHeight: 48, padding: 12, borderBottomWidth: 1, borderColor: "#ddd" },
  viewTabSelected: { borderBottomWidth: 3, borderColor: "#d9633b" },
});
