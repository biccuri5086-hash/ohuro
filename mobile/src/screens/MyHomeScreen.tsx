import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useMemo, useRef, useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { HOME_COORDINATE_MAX, HOME_FURNITURE_MAX } from "../../../src/lib/game/home-layout";
import { HomeCapacityError, coordinateFromTouch, furniturePreviewArt, previewHomeSource, type HomeData } from "../../../src/lib/game/home-preview";
import { serverHomeSource } from "../shared/homeSource";
import { Button } from "./LoginScreen";

const images = {
  furoisu: require("../../assets/preview/home/furoisu.png"),
  kago: require("../../assets/preview/home/kago.png"),
  tansu: require("../../assets/preview/home/tansu.png"),
  marumado: require("../../assets/preview/home/marumado.png"),
};
const itemImages: Record<string, keyof typeof images> = furniturePreviewArt;

export function MyHomeScreen({ supabase, session }: { supabase: SupabaseClient; session: Session }) {
  const [preview, setPreview] = useState(false);
  const [data, setData] = useState<HomeData>();
  const [selection, setSelection] = useState<string>();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const inFlight = useRef(false);
  const userId = session.user.id;
  const source = useMemo(() => preview ? previewHomeSource() : serverHomeSource(supabase, userId), [preview, supabase, userId]);

  useEffect(() => {
    let active = true;
    setData(undefined);
    setSelection(undefined);
    setError(undefined);
    source.read().then((result) => {
      if (active) setData(result);
    }).catch(() => {
      if (active) setError("家具の情報を読み込めませんでした。");
    });
    return () => { active = false; };
  }, [source]);

  const selected = data?.owned.find((entry) => entry.id === selection);
  const placement = data?.placed.find((entry) => entry.id === selection);

  async function run(action: () => Promise<HomeData>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(undefined);
    try {
      setData(await action());
    } catch (cause) {
      setError(cause instanceof HomeCapacityError ? `配置できる上限（${HOME_FURNITURE_MAX}個・仮）に達しています。` : "家具の情報を更新できませんでした。再読み込みできます。");
      // 読み込みも失敗したら操作を止め、再読み込みの入口を残す。
      try { setData(await source.read()); } catch { setData(undefined); }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function place(x: number, y: number) {
    if (!selected || !data) return;
    void run(() => source.place(selected, x, y, data));
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>マイホーム</Text>
      <Text style={styles.note}>試作画面・家具と絵の対応は仮です。お湯わらしは見本です。</Text>
      <Pressable
        accessibilityLabel="部屋。選んだ家具を置く、または動かす"
        accessibilityRole="button"
        disabled={busy || !selected || size.width <= 72 || size.height <= 72}
        style={styles.room}
        onLayout={({ nativeEvent }) => setSize({ width: nativeEvent.layout.width, height: nativeEvent.layout.height })}
        onPress={({ nativeEvent }) => place(coordinateFromTouch(nativeEvent.locationX - 36, size.width - 72), coordinateFromTouch(nativeEvent.locationY - 36, size.height - 72))}
      >
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Image source={require("../../assets/preview/home/bg-yado-room.png")} style={styles.background} resizeMode="cover" accessible accessibilityLabel="湯宿の部屋の背景（試作）" />
          <Image source={require("../../assets/preview/home/asahigitsune.png")} style={styles.pet} resizeMode="contain" accessible accessibilityLabel="あさひぎつね（試作見本）" />
          {data?.placed.map((entry) => {
            const item = data.owned.find((owned) => owned.id === entry.id);
            const art = item ? itemImages[item.itemId] : undefined;
            const position = { left: entry.x / HOME_COORDINATE_MAX * Math.max(0, size.width - 72), top: entry.y / HOME_COORDINATE_MAX * Math.max(0, size.height - 72) };
            return <View key={entry.id} style={[styles.piece, position, entry.id === selection && styles.selected]}>
              {art ? <Image source={images[art]} style={styles.pieceArt} resizeMode="contain" accessible accessibilityLabel={`${item?.name ?? "家具"}（仮）`} /> : <Text>{item?.name ?? "家具"}</Text>}
            </View>;
          })}
        </View>
      </Pressable>
      {preview && <Text>操作見本（所持・配置とも仮。保存されません）</Text>}
      {error && <Text accessibilityLiveRegion="polite">{error}</Text>}
      {!data && !error && <Text>家具を読み込み中…</Text>}
      <Button label="再読み込み" onPress={() => void run(() => source.read())} disabled={busy || (!data && !error)} />
      <Button label={preview ? "本人の所持品へ戻る" : "操作見本を試す"} onPress={() => { setData(undefined); setSelection(undefined); setPreview(!preview); }} disabled={busy} />
      <Text style={styles.subtitle}>家具を選ぶ</Text>
      {data?.owned.length === 0 && <Text>所持している家具はありません。</Text>}
      {data?.owned.map((item) => (
        <Button key={item.id} label={`${selection === item.id ? "選択中：" : ""}${item.name}（仮）${data.placed.some((entry) => entry.id === item.id) ? "・配置中" : ""}`} disabled={busy} onPress={() => setSelection(item.id)} />
      ))}
      {selected && <>
        <Text>{placement ? "部屋をタップして移動します。" : "部屋をタップして置きます。"}</Text>
        <Button label={placement ? "中央に移動" : "中央に置く"} disabled={busy} onPress={() => place(HOME_COORDINATE_MAX / 2, HOME_COORDINATE_MAX / 2)} />
        {placement && <Button label="しまう" disabled={busy} onPress={() => void run(() => source.remove(placement))} />}
      </>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 10, backgroundColor: "#fff" },
  title: { fontSize: 24, fontWeight: "bold" },
  subtitle: { fontSize: 18, fontWeight: "bold" },
  note: { color: "#555", lineHeight: 21 },
  room: { height: 260, borderRadius: 10, overflow: "hidden", backgroundColor: "#f5e5d6" },
  background: { width: "100%", height: "100%" },
  pet: { position: "absolute", width: 84, height: 84, bottom: 12, right: 10 },
  piece: { position: "absolute", width: 72, height: 72, alignItems: "center", justifyContent: "center" },
  pieceArt: { width: 68, height: 68 },
  selected: { borderWidth: 2, borderColor: "#d9633b", borderRadius: 6 },
});
