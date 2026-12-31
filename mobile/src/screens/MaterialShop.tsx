// お店の「素材」（Issue #309）。お湯わらしの節目に使う素材を、確認してからコインで買う。
//  - 読むのは DB の my_material_shop・my_player_level・my_coin_balance と、本人の購入の履歴だけ。
//    買うのは DB の関数 purchase_material だけで、送るのは素材と冪等キーだけ（値段・上限・曜日は送らない）
//  - 今日売っているか・今日あと何回かは、端末の時計で計算せず DB の値を出す
//  - 入浴の前にここを開く必要はない。急がせる表示（残り時間・期限など）は出さない
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState } from "react";
import { Modal, ScrollView, Text, View } from "react-native";
import {
  buyMaterial,
  cannotBuyMaterialReason,
  formatCoins,
  materialConfirmText,
  materialShopItems,
  newMaterialAttempt,
  parseCoinValue,
  parsePlayerLevel,
  playerLevelText,
  remainingText,
  singleFlight,
  unresolvedMaterialText,
  weekdaysText,
  type MaterialAttempt,
  type MaterialShopItem,
  type MaterialShopState,
} from "../shared/app";
import { Button, styles } from "./shopUi";

// 送ったけれど結果が分からない購入（利用者と素材ごと）。タブを切り替えて画面が作り直されても、同じキーでやり直せるように画面の外に置く。
// 端末には保存しない
const unresolved = new Map<string, MaterialAttempt>();

/** 確認の表示。step は、確認（confirm）→ 送信中（sending）→ 結果（done）か、結果が分からない（unknown） */
type Dialog = { attempt: MaterialAttempt; step: "confirm" | "sending" | "done" | "unknown" };

export function MaterialShop({ supabase, session }: { supabase: SupabaseClient; session: Session }) {
  const userId = session.user.id;
  const [state, setState] = useState<MaterialShopState | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [exclusive] = useState(singleFlight);
  const loadRequest = useRef(0);

  /** このキーの購入の履歴があるか。読めないときは false（結果が分からないままにする） */
  const find = useCallback(
    async (key: string): Promise<boolean> => {
      const found = await supabase.from("material_purchases").select("id").eq("user_id", userId).eq("idempotency_key", key);
      return !found.error && found.data.length > 0;
    },
    [supabase, userId],
  );

  const load = useCallback(async (): Promise<MaterialShopState | null> => {
    const request = ++loadRequest.current;
    const read = async (): Promise<MaterialShopState | null> => {
      // 前に送って結果が分からなかった購入が、済んでいれば片付ける
      for (const [slot, attempt] of unresolved) {
        if (slot.startsWith(`${userId}:`) && (await find(attempt.key))) unresolved.delete(slot);
      }
      const [shop, coins, mine] = await Promise.all([
        supabase.rpc("my_material_shop"),
        supabase.rpc("my_coin_balance"),
        supabase.rpc("my_player_level"),
      ]);
      const items = shop.error ? null : materialShopItems(shop.data);
      return (
        items && {
          items,
          balance: coins.error ? null : parseCoinValue(coins.data),
          player: mine.error ? null : parsePlayerLevel(mine.data),
        }
      );
    };
    const next = await read().catch(() => null);
    // 後から始めた読み込みを、遅い応答で上書きしない
    if (request === loadRequest.current) {
      setLoadFailed(!next);
      if (next) setState(next);
    }
    return next;
  }, [supabase, userId, find]);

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

  // 前の購入の結果が分からない素材では、新しく買わずに、前と同じ購入の続きを開く
  const open = (item: MaterialShopItem) => {
    const left = unresolved.get(`${userId}:${item.id}`);
    setMessage(left ? unresolvedMaterialText(left) : null);
    setDialog(left ? { attempt: left, step: "unknown" } : { attempt: newMaterialAttempt(item), step: "confirm" });
  };

  const send = (attempt: MaterialAttempt) =>
    run(async () => {
      const slot = `${userId}:${attempt.materialId}`;
      const sent = { ...attempt, sent: true };
      unresolved.set(slot, sent);
      setDialog({ attempt, step: "sending" });
      const result = await buyMaterial(
        attempt,
        () => supabase.rpc("purchase_material", { p_material_id: attempt.materialId, p_idempotency_key: attempt.key }),
        load,
        () => find(attempt.key),
      );
      if (result.settled) unresolved.delete(slot);
      // 送信中に閉じていたら開き直さない（結果は一覧の上に出る）
      setDialog((now) => now && { attempt: sent, step: result.settled ? "done" : "unknown" });
      return result.message;
    });

  return (
    <>
      <Text style={styles.text}>入浴でもらったコインで、お湯わらしの節目に使う素材を買えます。</Text>
      <Text style={styles.note}>
        値段・個数・売る曜日・必要なレベルは仮のもので、これから変わることがあります。日付は日本時間の朝 4 時に切り替わります。
      </Text>

      {message && !dialog && (
        <Text style={styles.text} accessibilityLiveRegion="polite">
          {message}
        </Text>
      )}
      {busy && <Text style={styles.note}>{state ? "確かめています…" : "読み込み中…"}</Text>}
      {loadFailed && (
        <Text style={styles.text} accessibilityLiveRegion="polite">
          {state ? "いまの状態を読み込めませんでした。下の表示は古いかもしれません。" : "素材の売り場を読み込めませんでした。"}
        </Text>
      )}
      {state && (
        <>
          <Text style={[styles.text, styles.bold]}>
            持っているコイン: {state.balance === null ? "読み込めませんでした" : formatCoins(state.balance)}
          </Text>
          <Text style={styles.text}>{playerLevelText(state.player)}</Text>
        </>
      )}
      {(loadFailed || state?.balance === null || state?.player === null) && (
        <Button label="再読み込み" onPress={reload} disabled={busy} />
      )}

      {state?.items.map((item) => {
        const left = unresolved.has(`${userId}:${item.id}`);
        const reason = left
          ? "前の購入の結果が、まだ分かっていません。"
          : cannotBuyMaterialReason(item, state.balance, state.player?.level ?? null);
        return (
          <View key={item.id} style={styles.card}>
            <Text style={styles.name}>{item.name}</Text>
            <Text style={styles.text}>
              {formatCoins(item.quantity)} 個で {formatCoins(item.price)} コイン
            </Text>
            <Text style={styles.text}>持っている数: {formatCoins(item.owned)} 個</Text>
            <Text style={styles.text}>{remainingText(item)}</Text>
            <Text style={styles.text}>売る曜日: {weekdaysText(item.weekdays)}</Text>
            <Text style={styles.text}>必要なプレイヤーレベル: {item.requiredPlayerLevel}</Text>
            {reason && <Text style={styles.text}>{reason}</Text>}
            {/* 表示が古いかもしれない間は、コインを使う操作を止める */}
            <Button
              label={left ? "前の購入を確かめる" : "買う"}
              spokenPrefix={item.name}
              onPress={() => open(item)}
              disabled={busy || loadFailed || (!left && reason !== null)}
            />
          </View>
        );
      })}

      <MaterialDialog
        dialog={dialog}
        balance={state?.balance ?? null}
        message={message}
        busy={busy}
        onSend={send}
        onClose={() => setDialog(null)}
      />
    </>
  );
}

/** 買う前の確認と、その結果。送信中でも閉じられる（通信を待つ間に、入浴の画面へ行けなくしないため） */
function MaterialDialog({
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
  onSend: (attempt: MaterialAttempt) => void;
  onClose: () => void;
}) {
  if (!dialog) return null;
  const { attempt, step } = dialog;
  const name = `${attempt.name} ${formatCoins(attempt.quantity)} 個`;
  return (
    <Modal transparent visible animationType="none" onRequestClose={onClose}>
      <View style={styles.backdrop} accessibilityViewIsModal>
        <ScrollView style={styles.sheet} contentContainerStyle={styles.sheetContent}>
          <Text style={styles.name} accessibilityRole="header">
            {step === "confirm" ? `${name}を買いますか？` : name}
          </Text>
          {step === "confirm" && balance !== null && (
            <>
              <Text style={styles.text}>{materialConfirmText(attempt, balance)}</Text>
              <Text style={styles.note}>買った後に返品はできません。</Text>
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
