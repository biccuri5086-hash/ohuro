// お湯わらしの「なかよし」（好感度。Issue #334・D-329-1）。お湯わらしの画面の中で開く。
//  - 絵をタップすると、なでる（DB の touch_pet）。1 日の上限はお湯わらし 1 体ごと。その子が上限に届いたら、責めない言い方で知らせる
//  - いっしょにお風呂に入る子を 1 体選ぶ（DB の set_bath_buddy）。選ばなくても、最初に来た子に入る
//  - 段階だけをハートで出し、好感度の数値は読まない・出さない（my_pet_affection は段階だけを返す）
//  - 好感度の量・上限・段階を決めるのは DB。アプリは送らない
//  - 段階ごとに開いたもの（称号・名前のセリフ・ボイスとエモートの「開いた／まだ」・レベル上限）は DB の my_pet_affection_rewards が決める（Issue #346・D-339-1）。
//    ボイスとエモートの中身（音声・絵）はまだ無いので、「開いた」とだけ出す
//  - 呼び名（お湯わらしが呼んでくれる、利用者の名前）は任意。DB の set_call_name だけで書き、外部のサービスへは送らない。ログに出さない
//  - なでるが受け付けられると、全部の子を合わせて 1 日 3 回まで少しのコインも付く（Issue #347・D-337-3。数は【仮】）。
//    好感度が最大の子をなでたときも、同じ 3 回の内で付く（D-347-1。「もういちばんのなかよしです」の文に「コイン +10」を足す）。
//    付けるのは DB の touch_pet で、アプリは量も回数も送らない。画面は DB が返した「コイン +10」と今日あと何回を出すだけ（文は touchPet が作る）
//  - なでて好感度が実際に上がったとき（DB が accepted を返したとき）だけ、絵の近くにハート（♥ の文字。新しい絵の素材は使わない）を出す（Issue #353。表示だけ）。
//    約 1 秒【仮。TOUCH_HEART_DURATION_MS】で上へふわっと動いて消える。端末の「動きを減らす」設定がオンなら、動かさずに出して消すだけ。
//    最大の子（コインだけ）・その子の 1 日の上限では出さない（touchPet が onHeart を呼ぶかで決める）。ハートは読み上げず、文で伝える。好感度の数値は出さない
//  - 入浴の前にここを開く必要はない
import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Image, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import {
  affectionStageView,
  buddyText,
  CALL_NAME_MAX_LENGTH,
  callNameLength,
  callNameLineText,
  levelCapText,
  parseAffectionRewards,
  parseAffectionState,
  parseCallName,
  saveBuddy,
  saveCallName,
  singleFlight,
  titleText,
  TOUCH_GUIDE_TEXT,
  TOUCH_HEART_DURATION_MS,
  touchCoinGuideText,
  touchGuideText,
  touchPet,
  unlocksText,
  UNLOCKS_NOTE_TEXT,
  type AffectionReward,
  type AffectionState,
  type Pet,
} from "../shared/app";
import { petArt } from "../shared/petArt";

export function PetAffection({ supabase, pets }: { supabase: SupabaseClient; pets: Pet[] }) {
  const [state, setState] = useState<AffectionState | null>(null);
  // 段階ごとに開いたもの（読めなければ null で、その部分だけ出さない）
  const [rewards, setRewards] = useState<Record<string, AffectionReward> | null>(null);
  // 呼び名（入れていなければ null、読めなければ undefined）と、入力中の値
  const [callName, setCallName] = useState<string | null | undefined>(undefined);
  const [nameInput, setNameInput] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [exclusive] = useState(singleFlight);
  const loadRequest = useRef(0);
  // 最後に読み込んだ呼び名（保存の後に、読み直した実際の値で結果を決めるため）
  const latestName = useRef<string | null | undefined>(undefined);
  // なでて好感度が上がったときのハート（どの子に出すか。key を変えて、続けてなでても出し直す）
  const [heart, setHeart] = useState<{ itemId: string; key: number } | null>(null);
  const heartKey = useRef(0);
  const clearHeart = useCallback(() => setHeart(null), []);
  // 端末の「動きを減らす」設定。読めるまでは動かさない側にしておく
  const [reduceMotion, setReduceMotion] = useState(true);

  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (active) setReduceMotion(enabled);
      })
      .catch(() => {});
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  const load = useCallback(async (): Promise<AffectionState | null> => {
    const request = ++loadRequest.current;
    const [stages, status, coins, unlocked, name] = await Promise.all([
      supabase.rpc("my_pet_affection"),
      supabase.rpc("my_affection_status"),
      supabase.rpc("my_touch_coins_left"),
      supabase.rpc("my_pet_affection_rewards"),
      supabase.rpc("my_call_name"),
    ]);
    const next = stages.error || status.error || coins.error ? null : parseAffectionState(stages.data, status.data, coins.data);
    const nextName = name.error ? undefined : parseCallName(name.data);
    // 後から始めた読み込みを、遅い応答で上書きしない（利用者が変わると、お湯わらしの画面ごと作り直される）
    if (request === loadRequest.current) {
      setLoadFailed(next === null);
      if (next) setState(next);
      setRewards(unlocked.error ? null : parseAffectionRewards(unlocked.data));
      setCallName(nextName);
      latestName.current = nextName;
    }
    return next;
  }, [supabase]);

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

  const showHeart = (itemId: string) => setHeart({ itemId, key: ++heartKey.current });
  const touch = (pet: Pet) =>
    run(() =>
      touchPet(pet.name, state?.stages[pet.item_id], () => supabase.rpc("touch_pet", { p_item_id: pet.item_id }), load, () => showHeart(pet.item_id)),
    );
  const choose = (pet: Pet) => run(() => saveBuddy(pet.item_id, pet.name, () => supabase.rpc("set_bath_buddy", { p_item_id: pet.item_id }), load));
  const reload = () => run(async () => ((await load()) ? "いまの状態を読み込みました。" : null));
  const reloadName = async () => {
    await load();
    return latestName.current;
  };
  const saveName = () =>
    run(async () => {
      const result = await saveCallName(nameInput, (name) => supabase.rpc("set_call_name", { p_name: name }), reloadName);
      setNameInput("");
      return result;
    });

  const disabled = busy || loadFailed;
  const buddyName = pets.find((p) => p.item_id === state?.buddy)?.name ?? null;
  const coinGuide = touchCoinGuideText(state?.touchCoinsLeft);

  return (
    <>
      {message && (
        <Text style={styles.text} accessibilityLiveRegion="polite">
          {message}
        </Text>
      )}
      {busy && <Text style={styles.note}>{state ? "確かめています…" : "読み込み中…"}</Text>}
      {loadFailed && (
        <>
          <Text style={styles.text} accessibilityLiveRegion="polite">
            {state ? "いまの状態を読み込めませんでした。下の表示は古いかもしれません。" : "なかよし度を読み込めませんでした。"}
          </Text>
          <Button label="読み直す" onPress={reload} disabled={busy} />
        </>
      )}
      {state && (
        <>
          <Text style={styles.text}>{buddyText(state, buddyName)}</Text>
          <Text style={styles.note}>{TOUCH_GUIDE_TEXT}</Text>
          {coinGuide && <Text style={styles.note}>{coinGuide}</Text>}
          <Text style={styles.note}>なかよし度は下がりません。入浴できない日があっても、そのままです。</Text>
          <View style={styles.card}>
            <Text style={[styles.text, styles.bold]}>呼び名（なくてもかまいません）</Text>
            <Text style={styles.note}>
              {callName === undefined
                ? "呼び名を読み込めませんでした。"
                : callName
                  ? `いまの呼び名: ${callName}`
                  : "呼び名は、まだありません。なかよくなると、お湯わらしが名前で呼んでくれます。"}
            </Text>
            <Text style={styles.note}>
              {CALL_NAME_MAX_LENGTH} 文字まで。おふろクエストのサーバーにだけ置き、ほかのサービスへは送りません。空にして保存すると消せます。
            </Text>
            <TextInput
              style={styles.input}
              value={nameInput}
              onChangeText={setNameInput}
              placeholder="呼び名"
              maxLength={CALL_NAME_MAX_LENGTH * 2}
              autoCorrect={false}
              autoComplete="off"
              accessibilityLabel={`呼び名（${CALL_NAME_MAX_LENGTH} 文字まで）`}
              editable={!disabled}
            />
            <Text style={styles.note}>
              {callNameLength(nameInput)} / {CALL_NAME_MAX_LENGTH} 文字
            </Text>
            <Button
              label={callNameLength(nameInput) > 0 ? "呼び名を保存する" : "呼び名を消す"}
              onPress={saveName}
              disabled={disabled || (callNameLength(nameInput) === 0 && !callName)}
            />
          </View>
          {pets.map((pet) => {
            const stage = affectionStageView(state.stages[pet.item_id]);
            const isBuddy = state.buddy === pet.item_id;
            const art = petArt[pet.item_id];
            return (
              <View key={pet.item_id} style={[styles.card, isBuddy && styles.cardChecked]}>
                <Pressable
                  onPress={() => touch(pet)}
                  disabled={disabled}
                  accessibilityRole="button"
                  accessibilityLabel={`${pet.name}をなでる`}
                  accessibilityState={{ disabled }}
                  style={({ pressed }) => [styles.header, (pressed || disabled) && styles.dim]}
                >
                  {art && <Image source={art} style={styles.art} resizeMode="contain" />}
                  <View style={styles.headerText}>
                    <Text style={styles.name}>{pet.name}</Text>
                    <Text style={styles.hearts} accessibilityLabel={stage.spoken}>
                      {stage.hearts}
                    </Text>
                    <Text style={styles.note}>{touchGuideText(state.touchesLeft[pet.item_id])}</Text>
                  </View>
                  {heart?.itemId === pet.item_id && <TouchHeart key={heart.key} reduceMotion={reduceMotion} onDone={clearHeart} />}
                </Pressable>
                {rewards?.[pet.item_id] && <Rewards reward={rewards[pet.item_id]!} callName={callName ?? null} />}
                {isBuddy ? (
                  <Text style={styles.text}>✓ いっしょにお風呂に入る子</Text>
                ) : (
                  <Button label="いっしょにお風呂に入る子にする" spokenPrefix={pet.name} onPress={() => choose(pet)} disabled={disabled} />
                )}
              </View>
            );
          })}
        </>
      )}
    </>
  );
}

/**
 * なでて好感度が上がったときのハート（Issue #353）。TOUCH_HEART_DURATION_MS【仮】の間、上へふわっと動いて消える。
 * 動きを減らす設定では動かさずに出して、同じ長さで消すだけ。読み上げない（文で伝える）。押す操作を邪魔しない
 */
function TouchHeart({ reduceMotion, onDone }: { reduceMotion: boolean; onDone: () => void }) {
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduceMotion) {
      const timer = setTimeout(onDone, TOUCH_HEART_DURATION_MS);
      return () => clearTimeout(timer);
    }
    const animation = Animated.timing(progress, { toValue: 1, duration: TOUCH_HEART_DURATION_MS, easing: Easing.out(Easing.quad), useNativeDriver: true });
    animation.start(({ finished }) => {
      if (finished) onDone();
    });
    return () => animation.stop();
  }, [reduceMotion, onDone, progress]);
  const motion = reduceMotion
    ? null
    : {
        opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }),
        transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [0, -32] }) }],
      };
  return (
    <Animated.View style={[styles.touchHeart, motion]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Text style={styles.touchHeartText}>♥</Text>
    </Animated.View>
  );
}

/** その子の段階で開いたもの。段階だけを見せ、好感度の数値は出さない */
function Rewards({ reward, callName }: { reward: AffectionReward; callName: string | null }) {
  const title = titleText(reward.title);
  const line = callNameLineText(reward, callName);
  return (
    <View style={styles.rewards}>
      {title && <Text style={[styles.text, styles.bold]}>{title}</Text>}
      {line && <Text style={styles.text}>{line}</Text>}
      <Text style={styles.text}>{levelCapText(reward)}</Text>
      {unlocksText(reward).map((text) => (
        <Text key={text} style={styles.note}>
          {text}
        </Text>
      ))}
      {(reward.voices > 0 || reward.emotes > 0) && <Text style={styles.note}>{UNLOCKS_NOTE_TEXT}</Text>}
    </View>
  );
}

/** 入浴の開始のボタン（塗りつぶし）より目立たせない、枠線のボタン */
function Button({ label, spokenPrefix, onPress, disabled }: { label: string; spokenPrefix?: string; onPress: () => void; disabled: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={spokenPrefix ? `${spokenPrefix}、${label}` : label}
      style={({ pressed }) => [styles.button, (pressed || disabled) && styles.dim]}
    >
      <Text style={[styles.text, styles.bold]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  text: { fontSize: 16, color: "#222" },
  note: { fontSize: 14, color: "#555" },
  bold: { fontWeight: "bold" },
  card: { gap: 8, padding: 12, borderWidth: 1, borderColor: "#999", borderRadius: 12 },
  cardChecked: { borderColor: "#222", backgroundColor: "#f6f3ef" },
  header: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 },
  headerText: { flex: 1 },
  art: { width: 72, height: 72 },
  name: { fontSize: 18, fontWeight: "bold", color: "#222" },
  hearts: { fontSize: 20, color: "#c0392b" },
  // なでたときのハートは、絵の上のあたりに重ねる（並びを動かさない）
  touchHeart: { position: "absolute", left: 24, top: 0 },
  touchHeartText: { fontSize: 28, color: "#c0392b" },
  rewards: { gap: 4 },
  input: { minHeight: 48, padding: 12, fontSize: 16, color: "#222", borderWidth: 1, borderColor: "#999", borderRadius: 8 },
  button: { alignItems: "center", justifyContent: "center", minHeight: 48, padding: 12, borderWidth: 1, borderColor: "#222", borderRadius: 8 },
  dim: { opacity: 0.6 },
});
