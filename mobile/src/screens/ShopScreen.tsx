// 家具のお店の画面（Issue #300）。売っている家具を並べ、確認してからコインで買う。
//  - 読むのは、全員が読める一覧と本人の行だけ（RLS）。買うのは DB の関数 purchase_furniture だけで、送るのは品目と冪等キーだけ（値段は送らない）
//  - 買った後は、成功でも失敗でも一覧・持っている数・残高を読み直す（../shared/app の buyFurniture）
//  - 入浴の前にここを開く必要はない。急がせる表示（残りの数・期限など）は出さない
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState } from "react";
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import {
  buyFurniture,
  cannotBuyReason,
  formatCoins,
  isUnresolved,
  newPurchaseAttempt,
  parseCoinValue,
  purchaseConfirmText,
  shopItems,
  singleFlight,
  unresolvedText,
  type PurchaseAttempt,
  type ShopItem,
  type ShopState,
} from "../shared/app";
import { furnitureArt } from "../shared/furnitureArt";

// 送ったけれど結果が分からない購入（利用者と品目ごと）。タブを切り替えて画面が作り直されても、同じキーでやり直せるように画面の外に置く。
// 端末には保存しない（アプリを終了したときは、読み直した所持数で確かめる）
const unresolved = new Map<string, PurchaseAttempt>();

/** 確認の表示。step は、確認（confirm）→ 送信中（sending）→ 結果（done）か、結果が分からない（unknown） */
type Dialog = { attempt: PurchaseAttempt; step: "confirm" | "sending" | "done" | "unknown" };

export function ShopScreen({ supabase, session }: { supabase: SupabaseClient; session: Session }) {
  const userId = session.user.id;
  const [state, setState] = useState<ShopState | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [exclusive] = useState(singleFlight);
  const loadRequest = useRef(0);

  const load = useCallback(async (): Promise<ShopState | null> => {
    const request = ++loadRequest.current;
    const read = async (): Promise<ShopState | null> => {
      const catalog = await supabase
        .from("furniture_catalog")
        .select("item_id, name, grade, price, purchase_limit")
        .eq("on_sale", true)
        .order("size")
        .order("price")
        .order("item_id");
      if (catalog.error) return null;
      const ids = catalog.data.map((row) => String(row.item_id));
      const [owned, coins] = await Promise.all([
        supabase.from("user_items").select("item_id").eq("user_id", userId).in("item_id", ids),
        supabase.rpc("my_coin_balance"),
      ]);
      const items = owned.error ? null : shopItems(catalog.data, owned.data);
      return items && { items, balance: coins.error ? null : parseCoinValue(coins.data) };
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

  const reload = () => run(async () => ((await load()) ? "いまの状態を読み込みました。" : null));

  const unresolvedOf = (item: ShopItem): PurchaseAttempt | null => {
    const attempt = unresolved.get(`${userId}:${item.id}`);
    return attempt && isUnresolved(attempt, item.owned) ? attempt : null;
  };

  // 前の購入の結果が分からない品では、新しく買わずに、前と同じ購入の続きを開く
  const open = (item: ShopItem) => {
    const left = unresolvedOf(item);
    setMessage(left && unresolvedText(left, item.owned));
    setDialog(left ? { attempt: left, step: "unknown" } : { attempt: newPurchaseAttempt(item), step: "confirm" });
  };

  const send = (attempt: PurchaseAttempt) =>
    run(async () => {
      const slot = `${userId}:${attempt.itemId}`;
      const sent = { ...attempt, sent: true };
      unresolved.set(slot, sent);
      setDialog({ attempt, step: "sending" });
      const result = await buyFurniture(
        attempt,
        () => supabase.rpc("purchase_furniture", { p_item_id: attempt.itemId, p_idempotency_key: attempt.key }),
        load,
      );
      if (result.settled) unresolved.delete(slot);
      // 送信中に閉じていたら開き直さない（結果は一覧の上に出る）
      setDialog((now) => now && { attempt: sent, step: result.settled ? "done" : "unknown" });
      return result.message;
    });

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        お店
      </Text>
      <Text style={styles.text}>
        入浴でもらったコインで、家具を買えます。部屋に置く画面は、まだ準備中です。買った家具は、持っている数に入ります。
      </Text>
      <Text style={styles.note}>値段と買える数は仮のもので、これから変わることがあります。</Text>

      {message && !dialog && (
        <Text style={styles.text} accessibilityLiveRegion="polite">
          {message}
        </Text>
      )}
      {busy && <Text style={styles.note}>{state ? "確かめています…" : "読み込み中…"}</Text>}
      {loadFailed && (
        <Text style={styles.text} accessibilityLiveRegion="polite">
          {state ? "いまの状態を読み込めませんでした。下の表示は古いかもしれません。" : "お店を読み込めませんでした。"}
        </Text>
      )}
      {state && (
        <Text style={[styles.text, styles.bold]}>
          持っているコイン: {state.balance === null ? "読み込めませんでした" : formatCoins(state.balance)}
        </Text>
      )}
      {(loadFailed || state?.balance === null) && <Button label="再読み込み" onPress={reload} disabled={busy} />}

      {state?.items.length === 0 && <Text style={styles.text}>いま売っている家具はありません。</Text>}
      {state?.items.map((item) => {
        const left = unresolvedOf(item) !== null;
        const reason = left ? "前の購入の結果が、まだ分かっていません。" : cannotBuyReason(item, state.balance);
        const label = left ? "前の購入を確かめる" : "買う";
        return (
          <View key={item.id} style={styles.card}>
            <View style={styles.header}>
              <FurnitureArt id={item.id} name={item.name} />
              <View style={styles.headerText}>
                <Text style={styles.name}>{item.name}</Text>
                <Text style={styles.text}>グレード: {item.gradeLabel}</Text>
                <Text style={styles.text}>{formatCoins(item.price)} コイン</Text>
                <Text style={styles.text}>持っている数: {item.owned} 個</Text>
                <Text style={styles.text}>買える数: {item.limit} 個まで</Text>
              </View>
            </View>
            {reason && <Text style={styles.text}>{reason}</Text>}
            {/* 表示が古いかもしれない間は、コインを使う操作を止める */}
            <Button
              label={label}
              spokenPrefix={item.name}
              onPress={() => open(item)}
              disabled={busy || loadFailed || (!left && reason !== null)}
            />
          </View>
        );
      })}

      <PurchaseDialog
        dialog={dialog}
        balance={state?.balance ?? null}
        message={message}
        busy={busy}
        onSend={send}
        onClose={() => setDialog(null)}
      />
    </ScrollView>
  );
}

/** 買う前の確認と、その結果。送信中でも閉じられる（通信を待つ間に、入浴の画面へ行けなくしないため） */
function PurchaseDialog({
  dialog,
  balance,
  message,
  busy,
  onSend,
  onClose,
}: {
  dialog: Dialog | null;
  balance: number | null;
  message: string | null;
  busy: boolean;
  onSend: (attempt: PurchaseAttempt) => void;
  onClose: () => void;
}) {
  if (!dialog) return null;
  const { attempt, step } = dialog;
  return (
    <Modal transparent visible animationType="none" onRequestClose={onClose}>
      <View style={styles.backdrop} accessibilityViewIsModal>
        <ScrollView style={styles.sheet} contentContainerStyle={styles.sheetContent}>
          <Text style={styles.name} accessibilityRole="header">
            {step === "confirm" ? `${attempt.name}を買いますか？` : attempt.name}
          </Text>
          <View style={styles.sheetArt}>
            <FurnitureArt id={attempt.itemId} name={attempt.name} />
          </View>
          {step === "confirm" && balance !== null && (
            <>
              <Text style={styles.text}>{purchaseConfirmText(attempt, balance)}</Text>
              <Text style={styles.note}>買った後に返品はできません。部屋に置く画面は、まだ準備中です。</Text>
              <Button label="コインを使って買う" primary onPress={() => onSend(attempt)} disabled={busy} />
            </>
          )}
          {step === "sending" && (
            <Text style={styles.text} accessibilityLiveRegion="polite">
              送っています…。閉じても、結果は後で確かめられます。
            </Text>
          )}
          {(step === "done" || step === "unknown") && message && (
            <Text style={styles.text} accessibilityLiveRegion="polite">
              {message}
            </Text>
          )}
          {step === "unknown" && (
            <Button label="同じ購入をもう一度送る" primary onPress={() => onSend(attempt)} disabled={busy} />
          )}
          <Button label={step === "confirm" ? "やめる" : "閉じる"} onPress={onClose} disabled={false} />
        </ScrollView>
      </View>
    </Modal>
  );
}

function FurnitureArt({ id, name }: { id: string; name: string }) {
  const art = furnitureArt[id];
  return art ? (
    <Image source={art} style={styles.art} resizeMode="contain" accessible accessibilityLabel={`${name}の絵`} />
  ) : (
    <Text style={styles.note}>絵は準備中です</Text>
  );
}

/** 塗りつぶし（primary）は、確認の表示の中だけで使う。一覧の「買う」は枠線にして目立たせない */
function Button({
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

const styles = StyleSheet.create({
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
});
