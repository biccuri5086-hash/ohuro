// 部屋の画面（Issue #395）。横向き（D-322-1）。決まった枠を選んで、持っている物に差し替える・外す（D-323-5・D-392-1）。
//  - 読むのは、全員が読める枠と品目の対応と、本人の行だけ（RLS）。置く・外すのは DB の関数だけで、送るのは枠と品目だけ
//  - 入浴の前にここを開く必要はない。急がせる表示や、集めることをあおる文言は出さない
//  - 枠の位置は仮（src/lib/game/room.ts）。絵が無い品は名前で出す
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { ROOM_CANVAS, ROOM_SLOTS, type RoomSlotDef } from "../../../src/lib/game/room";
import { changeRoom, parseRoom, roomChoices, singleFlight, type RoomState } from "../shared/app";
import { decorArt } from "../shared/decorArt";
import { furnitureArt } from "../shared/furnitureArt";
import { roomBackgroundArt } from "../shared/roomArt";
import { Button, styles } from "./shopUi";

// お店の家具の絵と、ガチャのテーマ家具の絵。どちらにも無い品は名前で出す
const itemArt = (id: string) => furnitureArt[id] ?? decorArt[id];

const percent = (value: number, of: number): `${number}%` => `${(value / of) * 100}%`;
// 一覧では、背景を最初に出す（部屋の上には枠が無いため）
const LIST_ORDER = [...ROOM_SLOTS].sort((a, b) => Number(a.box !== null) - Number(b.box !== null));

export function RoomScreen({ supabase, session, onBack }: { supabase: SupabaseClient; session: Session; onBack: () => void }) {
  const userId = session.user.id;
  const window = useWindowDimensions();
  const [state, setState] = useState<RoomState | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [selected, setSelected] = useState<RoomSlotDef | null>(null);
  const [area, setArea] = useState({ width: 0, height: 0 });
  const [exclusive] = useState(singleFlight);
  const loadRequest = useRef(0);

  const load = useCallback(async (): Promise<RoomState | null> => {
    const request = ++loadRequest.current;
    const read = async (): Promise<RoomState | null> => {
      const [types, placements] = await Promise.all([
        supabase.from("room_item_types").select("item_id, slot_type, items(name)"),
        supabase.from("room_placements").select("slot, user_items(item_id)").eq("user_id", userId),
      ]);
      if (types.error || placements.error || types.data.length === 0) return null;
      const ids = types.data.map((row) => String(row.item_id));
      const owned = await supabase.from("user_items").select("item_id").eq("user_id", userId).in("item_id", ids);
      return owned.error ? null : parseRoom(types.data, owned.data, placements.data);
    };
    const next = await read().catch(() => null);
    // 後から始めた読み込みを、遅い応答で上書きしない
    if (request === loadRequest.current) {
      setLoadFailed(!next);
      if (next) setState(next);
    }
    return next;
  }, [supabase, userId]);

  useEffect(() => {
    let active = true;
    load().finally(() => {
      if (active) setBusy(false);
    });
    return () => {
      active = false;
    };
  }, [load]);

  const run = (action: () => Promise<string | null>) =>
    exclusive(async () => {
      setBusy(true);
      setMessage(null);
      try {
        setMessage(await action());
      } finally {
        setBusy(false);
      }
    });

  const reload = () => run(async () => ((await load()) ? "いまの部屋を読み込みました。" : null));
  const place = (slot: RoomSlotDef, itemId: string) =>
    run(() => changeRoom(() => supabase.rpc("place_room_item", { p_slot: slot.slot, p_item_id: itemId }), load));
  const remove = (slot: RoomSlotDef) => run(() => changeRoom(() => supabase.rpc("remove_room_item", { p_slot: slot.slot }), load));

  const select = (slot: RoomSlotDef | null) => {
    setMessage(null);
    setSelected(slot);
  };

  const nameOf = (slot: RoomSlotDef): string | null => {
    const id = state?.placed[slot.slot];
    return id ? (state?.items.find((item) => item.id === id)?.name ?? "置いている物") : null;
  };

  // 横向きでは部屋の右に一覧を置く。向きを固定できず縦のままのときは、下に置く
  const landscape = window.width >= window.height;
  const width = Math.floor(Math.min(area.width, (area.height * ROOM_CANVAS.width) / ROOM_CANVAS.height));
  const background = state?.placed.haikei ? roomBackgroundArt[state.placed.haikei] : undefined;

  return (
    <View style={[local.root, { flexDirection: landscape ? "row" : "column" }]}>
      <View
        style={local.area}
        onLayout={({ nativeEvent }) => setArea({ width: nativeEvent.layout.width, height: nativeEvent.layout.height })}
      >
        {width > 0 && (
          <View style={[local.stage, { width, height: (width * ROOM_CANVAS.height) / ROOM_CANVAS.width }]}>
            {background ? (
              <Image source={background} style={local.fill} resizeMode="cover" accessible={false} />
            ) : (
              <>
                <View style={local.wall} />
                <View style={local.floor} />
              </>
            )}
            {ROOM_SLOTS.map((slot) => {
              if (!slot.box) return null;
              const id = state?.placed[slot.slot];
              const name = nameOf(slot);
              const art = id ? itemArt(id) : undefined;
              const { x, y, w, h } = slot.box;
              return (
                <Pressable
                  key={slot.slot}
                  onPress={() => select(slot)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: selected?.slot === slot.slot }}
                  accessibilityLabel={`${slot.label}の枠、${name ?? "空き"}`}
                  style={[
                    local.slot,
                    {
                      left: percent(x, ROOM_CANVAS.width),
                      top: percent(y, ROOM_CANVAS.height),
                      width: percent(w, ROOM_CANVAS.width),
                      height: percent(h, ROOM_CANVAS.height),
                    },
                    !id && local.empty,
                    selected?.slot === slot.slot && local.selected,
                  ]}
                >
                  {art ? (
                    <Image source={art} style={local.fill} resizeMode="contain" accessible={false} />
                  ) : (
                    // 狭い枠なので拡大は抑える。全文は一覧で読める
                    <Text style={[local.slotText, id !== undefined && local.nameTag]} maxFontSizeMultiplier={1.2}>
                      {name ?? slot.label}
                    </Text>
                  )}
                </Pressable>
              );
            })}
          </View>
        )}
      </View>

      <ScrollView style={landscape ? local.side : local.below} contentContainerStyle={local.panel}>
        <View style={local.head}>
          <Text style={styles.name} accessibilityRole="header">
            部屋
          </Text>
          <Button label="もどる" spokenPrefix="部屋を閉じる" onPress={onBack} disabled={false} />
        </View>
        {message && (
          <Text style={styles.text} accessibilityLiveRegion="polite">
            {message}
          </Text>
        )}
        {busy && <Text style={styles.note}>{state ? "確かめています…" : "読み込み中…"}</Text>}
        {loadFailed && (
          <>
            <Text style={styles.text} accessibilityLiveRegion="polite">
              {state ? "いまの部屋を読み込めませんでした。表示は古いかもしれません。" : "部屋を読み込めませんでした。"}
            </Text>
            <Button label="再読み込み" onPress={reload} disabled={busy} />
          </>
        )}

        {state && !selected && (
          <>
            <Text style={styles.note}>枠を選ぶと、持っている物に差し替えられます。</Text>
            {LIST_ORDER.map((slot) => (
              <Button key={slot.slot} label={`${slot.label}: ${nameOf(slot) ?? "空き"}`} onPress={() => select(slot)} disabled={false} />
            ))}
          </>
        )}

        {state && selected && (
          <>
            <Button label="枠の一覧へ" onPress={() => select(null)} disabled={false} />
            <Text style={[styles.text, styles.bold]} accessibilityRole="header">
              {selected.label}の枠
            </Text>
            <Text style={styles.text}>いま: {nameOf(selected) ?? "空き"}</Text>
            {state.placed[selected.slot] && <Button label="外す" onPress={() => remove(selected)} disabled={busy || loadFailed} />}
            {roomChoices(state, selected).length === 0 && <Text style={styles.note}>この枠に置ける物は、まだ持っていません。</Text>}
            {roomChoices(state, selected).map((choice) => (
              <View key={choice.id} style={styles.card}>
                {itemArt(choice.id) && (
                  <Image source={itemArt(choice.id)!} style={local.choiceArt} resizeMode="contain" accessible={false} />
                )}
                <Text style={[styles.text, styles.bold]}>{choice.name}</Text>
                <Text style={styles.note}>
                  持っている数 {choice.owned}・置いている数 {choice.used}
                </Text>
                <Button
                  label={choice.here ? "置いています" : "置く"}
                  spokenPrefix={choice.name}
                  onPress={() => place(selected, choice.id)}
                  disabled={busy || loadFailed || !choice.available}
                />
              </View>
            ))}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const local = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#fff" },
  area: { flex: 1, alignItems: "center", justifyContent: "center" },
  side: { width: 220, flexGrow: 0, borderLeftWidth: 1, borderColor: "#ddd" },
  below: { flex: 1, borderTopWidth: 1, borderColor: "#ddd" },
  panel: { padding: 12, paddingBottom: 32, gap: 8 },
  head: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 },
  stage: { overflow: "hidden" },
  fill: { width: "100%", height: "100%" },
  // 背景がないときの無地の壁と床【仮】。境目は背景の絵と同じ高さ
  wall: { height: percent(ROOM_CANVAS.floorY, ROOM_CANVAS.height), backgroundColor: "#f3ece2" },
  floor: { flex: 1, backgroundColor: "#e8c492", borderTopWidth: 2, borderColor: "#b98a55" },
  slot: { position: "absolute", alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: "transparent", borderRadius: 8 },
  empty: { borderColor: "#6b5a4a", borderStyle: "dashed", backgroundColor: "rgba(255, 255, 255, 0.5)" },
  selected: { borderColor: "#b4461f", borderStyle: "solid", borderWidth: 3 },
  slotText: { fontSize: 11, color: "#222", textAlign: "center" },
  nameTag: { padding: 2, borderRadius: 4, backgroundColor: "#fff" },
  choiceArt: { width: 64, height: 64, alignSelf: "center" },
});
