import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import { FlatList, Image, StyleSheet, Text, View } from "react-native";
import { catalog, ownershipOf, previewCatalogData, type CatalogData } from "../../../src/lib/game/catalog-preview";
import { catalogArt } from "../shared/catalogArt";
import { readCatalogOwnership } from "../shared/catalogOwnership";
import { Button } from "./LoginScreen";

export function CatalogScreen({ supabase, session }: { supabase: SupabaseClient; session: Session }) {
  const [data, setData] = useState<CatalogData>();
  const [attempt, setAttempt] = useState(0);
  const userId = session.user.id;

  useEffect(() => {
    let active = true;
    setData(undefined);
    readCatalogOwnership(supabase, userId).then((result) => {
      if (active) setData(result);
    }).catch(() => {
      if (active) setData(previewCatalogData);
    });
    return () => { active = false; };
  }, [supabase, userId, attempt]);

  return (
    <FlatList
      contentContainerStyle={styles.container}
      data={data ? catalog : []}
      keyExtractor={(entry) => entry.id}
      numColumns={2}
      columnWrapperStyle={styles.columns}
      ListHeaderComponent={<View style={styles.header}>
        <Text style={styles.title}>お湯わらし図鑑</Text>
        <Text style={styles.note}>試作画面・絵と所持品の対応、レア度は仮です。</Text>
        {!data && <Text>所持品を読み込み中…</Text>}
        {data?.source === "preview" && <>
          <Text>所持品を取得できなかったため、見本を表示しています。</Text>
          <Button label="再読み込み" onPress={() => setAttempt((prev) => prev + 1)} />
        </>}
      </View>}
      renderItem={({ item }) => {
        if (!data) return null;
        const status = ownershipOf(item, data);
        const stateLabel = status === "owned" ? "出会った（仮対応）" : status === "unowned" ? "まだ出会っていない（仮対応）" : "所持品との対応が未設定";
        const displayLabel = data.source === "preview" ? `見本・${stateLabel}` : stateLabel;
        return <View style={styles.card}>
          <Image source={catalogArt[item.id]} style={[styles.art, status !== "owned" && styles.silhouette]} resizeMode="contain" accessible accessibilityLabel={`${item.name}・${displayLabel}${status === "owned" ? "" : "・シルエット"}`} />
          <Text style={styles.name}>{item.name}</Text>
          <Text>{item.tier === null ? "レア度 未設定" : `レア度 ${item.tier}（仮）`}</Text>
          <Text>{displayLabel}</Text>
        </View>;
      }}
    />
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 10, backgroundColor: "#fff" },
  header: { gap: 8, marginBottom: 14 },
  title: { fontSize: 24, fontWeight: "bold" },
  note: { color: "#555" },
  columns: { gap: 10 },
  card: { flex: 1, minWidth: 0, borderRadius: 12, backgroundColor: "#f6f3ef", padding: 12, gap: 6 },
  art: { width: "100%", height: 110 },
  silhouette: { tintColor: "#767676" },
  name: { fontSize: 16, fontWeight: "bold" },
});
