import { useRef, useState } from "react";
import { Image, ScrollView, StyleSheet, Text, View } from "react-native";
import { previewGachaCost, previewGachaSource, type GachaSource, type GachaResponse, type PreviewScenario } from "../../../src/lib/game/gacha-preview";
import { Button } from "./LoginScreen";

const artwork = {
  asahigitsune: require("../../assets/preview/asahigitsune.png"),
  furoisu: require("../../assets/preview/furoisu.png"),
};
const scenarios = [
  { id: "success", label: "お湯わらしの結果" },
  { id: "furniture", label: "家具の結果" },
  { id: "insufficient", label: "残高不足" },
  { id: "network", label: "通信失敗" },
] as const;

export function GachaScreen({ source }: { source?: GachaSource } = {}) {
  const [scenario, setScenario] = useState<PreviewScenario>("success");
  const [response, setResponse] = useState<GachaResponse>();
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const activeSource = source ?? previewGachaSource(scenario);
  const balance = response && response.status !== "network" ? response.balance : activeSource.initialBalance;

  async function draw() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      setResponse(await activeSource.draw());
    } catch {
      setResponse({ status: "network" });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>無料ガチャ</Text>
      <Text style={styles.note}>試作画面・応答見本（仮）</Text>
      <Text>コイン残高　{balance} 枚（仮）</Text>
      <Image source={require("../../assets/preview/gacha.png")} style={styles.machine} resizeMode="contain" accessible accessibilityLabel="ガチャ機の試作見本" />
      <Text>1回 {previewGachaCost} 枚（仮）</Text>
      <Text style={styles.note}>排出率・重複時の扱いは未確定です。見本では実際のコイン消費やアイテム付与はありません。</Text>
      <Button label="ガチャを引く（見本）" onPress={draw} disabled={busy} />
      <View accessibilityLiveRegion="polite" style={styles.result}>
        {response?.status === "success" && <>
          <Text style={styles.subtitle}>結果の見本</Text>
          <Image source={artwork[response.result.art]} style={styles.art} resizeMode="contain" accessible accessibilityLabel={`${response.result.name}の試作見本`} />
          <Text>{response.result.name}</Text>
          <Text>レア度 {response.result.rarity}（仮）</Text>
        </>}
        {response?.status === "insufficient" && <Text>コインが不足しています。</Text>}
        {response?.status === "network" && <Text>通信できませんでした。もう一度お試しください。</Text>}
      </View>
      {!source && <Text style={styles.subtitle}>試作の応答を選ぶ</Text>}
      {!source && scenarios.map(({ id, label }) => (
        <Button key={id} label={scenario === id ? `選択中：${label}` : label} disabled={busy} onPress={() => {
          setScenario(id);
          setResponse(undefined);
        }} />
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 12, backgroundColor: "#fff" },
  title: { fontSize: 24, fontWeight: "bold" },
  subtitle: { fontSize: 18, fontWeight: "bold" },
  note: { color: "#555", fontSize: 14, lineHeight: 21 },
  machine: { width: "100%", height: 180 },
  result: { alignItems: "center", gap: 8 },
  art: { width: 140, height: 140 },
});
