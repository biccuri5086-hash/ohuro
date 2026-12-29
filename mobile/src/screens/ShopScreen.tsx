// お店の画面（Issue #300・#309）。「家具」と「素材」を切り替える。素材の中身は MaterialShop。
// 素材は凍結 D-323-3 のため、SHOW_MATERIALS（../shared/features）が false の間は切り替えを出さず、家具だけを出す（Issue #328）。
// 家具は、売っている物を並べ、確認してからコインで買う。
//  - 読むのは、全員が読める一覧と本人の行だけ（RLS）。買うのは DB の関数 purchase_furniture だけで、送るのは品目と冪等キーだけ（値段は送らない）
//  - 買った後は、成功でも失敗でも一覧・持っている数・残高を読み直す（../shared/app の buyFurniture）
//  - 入浴の前にここを開く必要はない。急がせる表示（残りの数・期限など）は出さない
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState } from "react";
import { Image, Modal, Pressable, ScrollView, Text, View } from "react-native";
import {
  buyFurniture,
  cannotBuyReason,
  formatCoins,
  isUnresolved,
  newPurchaseAttempt,
  parseCoinValue,
  parsePlayerLevel,
  playerLevelText,
  purchaseConfirmText,
  shopItems,
  singleFlight,
  unresolvedText,
  type PurchaseAttempt,
  type ShopItem,
  type PlayerLevel,
  type ShopState,
} from "../shared/app";
import { SHOW_MATERIALS } from "../shared/features";
import { furnitureArt } from "../shared/furnitureArt";
import { MaterialShop } from "./MaterialShop";
import { Button, styles } from "./shopUi";

// 送ったけれど結果が分からない購入（利用者と品目ごと）。タブを切り替えて画面が作り直されても、同じキーでやり直せるように画面の外に置く。
// 端末には保存しない（アプリを終了したときは、読み直した所持数で確かめる）
const unresolved = new Map<string, PurchaseAttempt>();

/** 確認の表示。step は、確認（confirm）→ 送信中（sending）→ 結果（done）か、結果が分からない（unknown） */
type Dialog = { attempt: PurchaseAttempt; step: "confirm" | "sending" | "done" | "unknown" };

export function ShopScreen({ supabase, session }: { supabase: SupabaseClient; session: Session }) {
  const userId = session.user.id;
  const [view, setView] = useState<"furniture" | "materials">("furniture");
  const [state, setState] = useState<ShopState | null>(null);
  const [player, setPlayer] = useState<PlayerLevel | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [exclusive] = useState(singleFlight);
  const loadRequest = useRef(0);

  const load = useCallback(async (): Promise<ShopState | null> => {
    const request = ++loadRequest.current;
    let level: PlayerLevel | null = null;
    const read = async (): Promise<ShopState | null> => {
      const catalog = await supabase
        .from("furniture_catalog")
        .select("item_id, name, grade, price, purchase_limit, required_player_level")
        .eq("on_sale", true)
        .order("size")
        .order("price")
        .order("item_id");
      if (catalog.error) return null;
      const ids = catalog.data.map((row) => String(row.item_id));
      const [owned, coins, mine] = await Promise.all([
        supabase.from("user_items").select("item_id").eq("user_id", userId).in("item_id", ids),
        supabase.rpc("my_coin_balance"),
        supabase.rpc("my_player_level"),
      ]);
      level = mine.error ? null : parsePlayerLevel(mine.data);
      const items = owned.error ? null : shopItems(catalog.data, owned.data);
      return items && { items, balance: coins.error ? null : parseCoinValue(coins.data), playerLevel: level?.level ?? null };
    };
    const next = await read().catch(() => null);
    // 後から始めた読み込みを、遅い応答で上書きしない
    if (request === loadRequest.current) {
      setLoadFailed(!next);
      if (next) {
        setState(next);
        setPlayer(level);
      }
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

  // 素材を買った後に戻ったときに、古い残高を出さないように読み直す
  const showFurniture = () => {
    setView("furniture");
    void run(async () => {
      await load();
      return null;
    });
  };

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
      {SHOW_MATERIALS && (
        <View style={styles.views} accessibilityRole="tablist">
          <ViewTab label="家具" selected={view === "furniture"} onPress={showFurniture} />
          <ViewTab label="素材" selected={view === "materials"} onPress={() => setView("materials")} />
        </View>
      )}
      {SHOW_MATERIALS && view === "materials" ? (
        <MaterialShop supabase={supabase} session={session} />
      ) : (
        <>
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
          {state && <Text style={styles.text}>{playerLevelText(player)}</Text>}
          {(loadFailed || state?.balance === null || state?.playerLevel === null) && (
            <Button label="再読み込み" onPress={reload} disabled={busy} />
          )}

          {state?.items.length === 0 && <Text style={styles.text}>いま売っている家具はありません。</Text>}
          {state?.items.map((item) => {
            const left = unresolvedOf(item) !== null;
            const reason = left ? "前の購入の結果が、まだ分かっていません。" : cannotBuyReason(item, state.balance, state.playerLevel);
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
                    {item.requiredPlayerLevel > 1 && (
                      <Text style={styles.text}>必要なプレイヤーレベル: {item.requiredPlayerLevel}</Text>
                    )}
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
        </>
      )}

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

function ViewTab({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityState={{ selected }}
      style={[styles.viewTab, selected && styles.viewTabSelected]}
    >
      <Text style={[styles.text, selected && styles.bold]}>{label}</Text>
    </Pressable>
  );
}
