// ガチャの画面（Issue #398）。「引く」「交換」「排出率」を切り替える。無料ガチャだけ（有料の仕組みは無い）。
//  - 読むのは、全員が読める排出の表と品目、本人の行だけ（RLS）。引く・交換する・受け取るのは DB の関数だけで、
//    送るのは回数か品目と冪等キーだけ（利用者・費用・結果は送らない）。抽選はサーバーがして、ここは結果を表示するだけ
//  - 費用・回数・かけらの量は DB から読む（public.my_gacha_status）。率は排出の表から計算する。数値はすべて【仮】
//  - 入浴の前にここを開く必要はない。急がせる表示や、当たりやすさをあおる文言は出さない
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import {
  cannotPullReason,
  exchangeChoices,
  exchangeCost,
  formatCoins,
  gachaCall,
  gachaConfirm,
  gachaKindLabel,
  gachaOdds,
  gachaUnresolvedText,
  newExchangeAttempt,
  newPityAttempt,
  newPullAttempt,
  parseCoinValue,
  parseGachaItems,
  parseGachaStatus,
  pityChoices,
  runGachaAttempt,
  singleFlight,
  starsText,
  type GachaAttempt,
  type GachaItem,
  type GachaResult,
  type GachaState,
} from "../shared/app";
import { decorArt } from "../shared/decorArt";
import { gachaArt, gachaBallArt } from "../shared/gachaArt";
import { petArt } from "../shared/petArt";
import { Button, styles } from "./shopUi";

// 送ったけれど結果が分からない操作（利用者ごとに 1 つ）。タブを切り替えて画面が作り直されても、同じキーでやり直せるように画面の外に置く。
// 端末には保存しない（アプリを終了したときは、読み直した残高と持ち物で確かめる）
const unresolved = new Map<string, GachaAttempt>();

/** 演出の長さ（ミリ秒）【仮】。約 5 秒以内で、飛ばせる */
const SHAKE_MS = 2000;
const DROP_MS = 1200;

type Section = "draw" | "exchange" | "rates";
/** 確認（confirm）→ 送信中（sending）→ 演出（anim）→ 結果（done）か、結果が分からない（unknown） */
type Dialog = { attempt: GachaAttempt; step: "confirm" | "sending" | "anim" | "done" | "unknown"; results: GachaResult[] | null };

export function GachaScreen({ supabase, session }: { supabase: SupabaseClient; session: Session }) {
  const userId = session.user.id;
  const [view, setView] = useState<Section>("draw");
  const [state, setState] = useState<GachaState | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [lastResults, setLastResults] = useState<GachaResult[] | null>(null);
  const [exclusive] = useState(singleFlight);
  const loadRequest = useRef(0);

  const load = useCallback(async (): Promise<GachaState | null> => {
    const request = ++loadRequest.current;
    const read = async (): Promise<GachaState | null> => {
      const [pool, mine, coins] = await Promise.all([
        supabase.from("gacha_pool").select("item_id, weight, items(name, kind, rarity_tier)"),
        supabase.rpc("my_gacha_status"),
        supabase.rpc("my_coin_balance"),
      ]);
      if (pool.error || mine.error || pool.data.length === 0) return null;
      const ids = pool.data.map((row) => String(row.item_id));
      const owned = await supabase.from("user_items").select("item_id").eq("user_id", userId).in("item_id", ids);
      if (owned.error) return null;
      const items = parseGachaItems(pool.data, owned.data);
      const status = parseGachaStatus(mine.data);
      return items && status && { items, status, balance: coins.error ? null : parseCoinValue(coins.data) };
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

  const left = unresolved.get(userId) ?? null;
  // 表示が古いかもしれない間と、前の結果が分からない間は、コインやかけらを使う操作を止める
  const blocked = busy || loadFailed || left !== null;

  const ask = (attempt: GachaAttempt) => {
    setMessage(null);
    setDialog({ attempt, step: "confirm", results: null });
  };

  const openUnresolved = () => {
    if (!left) return;
    setMessage(gachaUnresolvedText(left));
    setDialog({ attempt: left, step: "unknown", results: null });
  };

  const send = (attempt: GachaAttempt) =>
    run(async () => {
      const sent: GachaAttempt = { ...attempt, sent: true };
      unresolved.set(userId, sent);
      setDialog({ attempt, step: "sending", results: null });
      const call = gachaCall(attempt);
      const result = await runGachaAttempt(attempt, () => supabase.rpc(call.fn, call.args), load, state?.items ?? []);
      if (result.settled) unresolved.delete(userId);
      if (result.results) setLastResults(result.results);
      // 送信中に閉じていたら開き直さない（結果は画面に出る）
      const step = !result.settled ? "unknown" : result.results ? "anim" : "done";
      setDialog((now) => now && { attempt: sent, step, results: result.results });
      return result.message;
    });

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        ガチャ
      </Text>
      <View style={styles.views} accessibilityRole="tablist">
        <ViewTab label="引く" selected={view === "draw"} onPress={() => setView("draw")} />
        <ViewTab label="交換" selected={view === "exchange"} onPress={() => setView("exchange")} />
        <ViewTab label="排出率" selected={view === "rates"} onPress={() => setView("rates")} />
      </View>

      {message && !dialog && (
        <Text style={styles.text} accessibilityLiveRegion="polite">
          {message}
        </Text>
      )}
      {busy && <Text style={styles.note}>{state ? "確かめています…" : "読み込み中…"}</Text>}
      {loadFailed && (
        <Text style={styles.text} accessibilityLiveRegion="polite">
          {state ? "いまの状態を読み込めませんでした。下の表示は古いかもしれません。" : "ガチャを読み込めませんでした。"}
        </Text>
      )}
      {(loadFailed || state?.balance === null) && <Button label="再読み込み" onPress={reload} disabled={busy} />}
      {left && !dialog && (
        <>
          <Text style={styles.text}>前の操作の結果が、まだ分かっていません。確かめるまで、次の操作はできません。</Text>
          <Button label="前の操作を確かめる" onPress={openUnresolved} disabled={busy} />
        </>
      )}

      {state && (
        <>
          <Text style={[styles.text, styles.bold]}>
            持っているコイン: {state.balance === null ? "読み込めませんでした" : formatCoins(state.balance)}
          </Text>
          <Text style={styles.text}>持っているかけら: {formatCoins(state.status.shards)} 個</Text>
          <Text style={styles.text}>
            次に 1 つ選べるまで: あと {state.status.pullsUntilNextClaim} 回（{state.status.pityPulls} 回ごと。いまの合計 {state.status.totalPulls} 回）
          </Text>
          {state.status.pityClaimsAvailable > 0 && (
            <Text style={styles.text}>選んで受け取れる回数: {state.status.pityClaimsAvailable} 回（「交換」で選べます）</Text>
          )}
        </>
      )}

      {state && view === "draw" && (
        <DrawView state={state} blocked={blocked} lastResults={dialog ? null : lastResults} onPull={(count) => ask(newPullAttempt(count, state.status))} />
      )}
      {state && view === "exchange" && (
        <ExchangeView
          state={state}
          blocked={blocked}
          onExchange={(item) => ask(newExchangeAttempt(item, state.status))}
          onClaim={(item) => ask(newPityAttempt(item))}
        />
      )}
      {state && view === "rates" && <RatesView items={state.items} />}

      {dialog && state && (
        <GachaDialog
          dialog={dialog}
          state={state}
          message={message}
          busy={busy}
          onSend={send}
          onShown={() => setDialog((now) => now && { ...now, step: "done" })}
          onClose={() => setDialog(null)}
        />
      )}
    </ScrollView>
  );
}

function DrawView({
  state,
  blocked,
  lastResults,
  onPull,
}: {
  state: GachaState;
  blocked: boolean;
  lastResults: GachaResult[] | null;
  onPull: (count: 1 | 10) => void;
}) {
  const { status, balance } = state;
  const options = [
    { count: 1 as const, label: `1回引く（${formatCoins(status.singleCost)} コイン）`, cost: status.singleCost },
    { count: 10 as const, label: `10連を引く（${formatCoins(status.tenCost)} コイン・${status.tenResults}個）`, cost: status.tenCost },
  ];
  return (
    <>
      <View style={local.stage}>
        <Image source={gachaArt.background} style={local.background} resizeMode="cover" accessible={false} />
        <Image source={gachaArt.machine} style={local.machine} resizeMode="contain" accessible accessibilityLabel="ガチャの装置の絵" />
      </View>
      <Text style={styles.note}>
        入浴でもらったコインで引けます。費用や率は仮のもので、これから変わることがあります。装飾は部屋の画面で枠に置けます。衣装を着せる画面は、まだ準備中です。
      </Text>
      {options.map((o) => {
        const reason = cannotPullReason(o.cost, balance);
        return (
          <View key={o.count} style={local.option}>
            <Button label={o.label} onPress={() => onPull(o.count)} disabled={blocked || reason !== null} />
            {reason && <Text style={styles.note}>{reason}</Text>}
          </View>
        );
      })}
      {lastResults && (
        <>
          <Text style={styles.name} accessibilityRole="header">
            直近の結果
          </Text>
          <ResultList results={lastResults} />
        </>
      )}
    </>
  );
}

function ExchangeView({
  state,
  blocked,
  onExchange,
  onClaim,
}: {
  state: GachaState;
  blocked: boolean;
  onExchange: (item: GachaItem) => void;
  onClaim: (item: GachaItem) => void;
}) {
  const { status, items } = state;
  const claimable = status.pityClaimsAvailable > 0 ? pityChoices(items) : [];
  const exchangeable = exchangeChoices(items);
  return (
    <>
      {claimable.length > 0 && (
        <>
          <Text style={styles.name} accessibilityRole="header">
            選んで受け取る
          </Text>
          <Text style={styles.note}>★3 のお湯わらしか装飾のうち、持っていないものを 1 つ選べます。</Text>
          {claimable.map((item) => (
            <ItemCard key={item.id} item={item} detail="">
              <Button label="受け取る" spokenPrefix={item.name} onPress={() => onClaim(item)} disabled={blocked} />
            </ItemCard>
          ))}
        </>
      )}
      <Text style={styles.name} accessibilityRole="header">
        かけらで交換
      </Text>
      <Text style={styles.note}>持っている品がまた出ると、かけらになります。お湯わらしは交換できません。</Text>
      {exchangeable.length === 0 && <Text style={styles.text}>交換できる品は、すべて持っています。</Text>}
      {exchangeable.map((item) => {
        const cost = exchangeCost(item, status);
        const short = cost - status.shards;
        return (
          <ItemCard key={item.id} item={item} detail={`かけら ${formatCoins(cost)} 個${short > 0 ? `（あと ${formatCoins(short)} 個）` : ""}`}>
            <Button label="交換する" spokenPrefix={item.name} onPress={() => onExchange(item)} disabled={blocked || short > 0} />
          </ItemCard>
        );
      })}
    </>
  );
}

function RatesView({ items }: { items: GachaItem[] }) {
  const tables = [
    { title: "1回と、10連の 1〜10 個目", odds: gachaOdds(items, false) },
    { title: "10連の 11 個目（★2 以上の装飾だけ）", odds: gachaOdds(items, true) },
  ];
  return (
    <>
      <Text style={styles.note}>率は仮のもので、これから変わることがあります。</Text>
      {tables.map(({ title, odds }) => (
        <View key={title} style={local.option}>
          <Text style={styles.name} accessibilityRole="header">
            {title}
          </Text>
          {odds.groups.map((g) => (
            <Text key={g.label} style={[styles.text, styles.bold]}>
              {g.label}（{g.count} 点）: 合計 {g.sum}・1 点 {g.each}
            </Text>
          ))}
          {odds.rows.map(({ item, rate }) => (
            <Text key={item.id} style={styles.note}>
              {starsText(item.stars)} {item.name}: {rate}
            </Text>
          ))}
        </View>
      ))}
    </>
  );
}

/** 品の絵。絵が無いもの（背景・金魚の装飾・衣装・ゆのすけ以外のお湯わらし）は、★の色の玉で出す【仮】 */
function ItemArt({ itemId, stars }: { itemId: string; stars: number }) {
  return <Image source={petArt[itemId] ?? decorArt[itemId] ?? gachaBallArt[stars]!} style={local.itemArt} resizeMode="contain" accessible={false} />;
}

function ItemCard({ item, detail, children }: { item: GachaItem; detail: string; children: React.ReactNode }) {
  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <ItemArt itemId={item.id} stars={item.stars} />
        <View style={styles.headerText}>
          <Text style={styles.name}>{item.name}</Text>
          <Text style={styles.text}>
            {starsText(item.stars)} {gachaKindLabel(item.kind)}
          </Text>
          {detail !== "" && <Text style={styles.text}>{detail}</Text>}
        </View>
      </View>
      {children}
    </View>
  );
}

function ResultList({ results }: { results: GachaResult[] }) {
  return (
    <>
      {results.map((r) => (
        <View key={r.position} style={styles.header}>
          <ItemArt itemId={r.itemId} stars={r.stars} />
          <View style={styles.headerText}>
            <Text style={[styles.text, styles.bold]}>
              {starsText(r.stars)} {r.name}
            </Text>
            <Text style={styles.text}>{r.duplicate ? `持っている品なので、かけら ${r.shards} 個になりました` : "持ち物に入りました"}</Text>
          </View>
        </View>
      ))}
    </>
  );
}

/** 確認と結果の表示。送信中でも閉じられる（通信を待つ間に、入浴の画面へ行けなくしないため） */
function GachaDialog({
  dialog,
  state,
  message,
  busy,
  onSend,
  onShown,
  onClose,
}: {
  dialog: Dialog;
  state: GachaState;
  message: string | null;
  busy: boolean;
  onSend: (attempt: GachaAttempt) => void;
  onShown: () => void;
  onClose: () => void;
}) {
  const { attempt, step, results } = dialog;
  const confirm = gachaConfirm(attempt, state.status, state.balance);
  return (
    <Modal transparent visible animationType="none" onRequestClose={onClose}>
      <View style={styles.backdrop} accessibilityViewIsModal>
        <ScrollView style={styles.sheet} contentContainerStyle={styles.sheetContent}>
          <Text style={styles.name} accessibilityRole="header">
            {step === "confirm" ? confirm.title : "ガチャ"}
          </Text>
          {step === "confirm" && (
            <>
              <Text style={styles.text}>{confirm.text}</Text>
              <Button label={confirm.action} primary onPress={() => onSend(attempt)} disabled={busy} />
            </>
          )}
          {step === "sending" && (
            <Text style={styles.text} accessibilityLiveRegion="polite">
              送っています…。閉じても、結果は後で確かめられます。
            </Text>
          )}
          {step === "anim" && results && <PullAnimation stars={Math.max(...results.map((r) => r.stars))} onDone={onShown} />}
          {(step === "done" || step === "unknown") && message && (
            <Text style={styles.text} accessibilityLiveRegion="polite">
              {message}
            </Text>
          )}
          {step === "done" && results && <ResultList results={results} />}
          {step === "unknown" && <Button label="同じ内容でもう一度送る" primary onPress={() => onSend(attempt)} disabled={busy} />}
          {step !== "anim" && <Button label={step === "confirm" ? "やめる" : "閉じる"} onPress={onClose} disabled={false} />}
        </ScrollView>
      </View>
    </Modal>
  );
}

/** 装置が揺れて、玉が 1 つ出る。結果はもう決まっていて、ここは見せるだけ。動きを減らす設定のときは出さない */
function PullAnimation({ stars, onDone }: { stars: number; onDone: () => void }) {
  const [shake] = useState(() => new Animated.Value(0));
  const [drop] = useState(() => new Animated.Value(0));
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    let active = true;
    const animation = Animated.sequence([
      Animated.timing(shake, { toValue: 8, duration: SHAKE_MS, useNativeDriver: true }),
      Animated.timing(drop, { toValue: 1, duration: DROP_MS, useNativeDriver: true }),
    ]);
    const start = () =>
      animation.start(({ finished }) => {
        if (finished && active) done.current();
      });
    AccessibilityInfo.isReduceMotionEnabled().then(
      (reduce) => {
        if (!active) return;
        if (reduce) done.current();
        else start();
      },
      () => active && start(),
    );
    return () => {
      active = false;
      animation.stop();
    };
  }, [shake, drop]);

  const rotate = shake.interpolate({
    inputRange: [0, 1, 2, 3, 4, 5, 6, 7, 8],
    outputRange: ["0deg", "-6deg", "6deg", "-6deg", "6deg", "-6deg", "6deg", "-3deg", "0deg"],
  });
  const translateY = drop.interpolate({ inputRange: [0, 1], outputRange: [-40, 0] });
  return (
    <>
      <View style={local.animation} accessible accessibilityLabel="ガチャを回しています">
        <Animated.Image source={gachaArt.machine} style={[local.animationMachine, { transform: [{ rotate }] }]} resizeMode="contain" />
        <Animated.Image source={gachaBallArt[stars]!} style={[local.ball, { opacity: drop, transform: [{ translateY }] }]} resizeMode="contain" />
      </View>
      <Button label="演出を飛ばす" onPress={onDone} disabled={false} />
    </>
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

const local = StyleSheet.create({
  // 背景の絵（縦長）の上下を少し切って、装置を床の上に置く
  stage: { width: "100%", maxWidth: 360, aspectRatio: 4 / 5, alignSelf: "center", overflow: "hidden" },
  background: { position: "absolute", left: 0, top: 0, width: "100%", height: "100%" },
  machine: { position: "absolute", left: "11%", bottom: "17%", width: "78%", height: "62%" },
  option: { gap: 4 },
  itemArt: { width: 56, height: 56 },
  animation: { alignItems: "center", gap: 8 },
  animationMachine: { width: 200, height: 200 },
  ball: { width: 80, height: 80 },
});
