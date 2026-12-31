// お湯わらしの画面（Issue #288・#334）。「育成」（レベル・経験値・凸・節目）と「編成」（経験値が入る子を選ぶ）と「なかよし」（好感度。なでる・いっしょにお風呂に入る子。中身は PetAffection）を切り替える。
//  - 読むのは本人の行だけ（RLS）。書き込みは DB の関数（break_pet_milestone・set_pet_party）だけで、費用・レベル・編成の可否は DB が決める
//  - 操作の後は、成功でも失敗でも読み直して実際の状態を出す（../shared/app の breakMilestone・saveParty）
//  - 好感度の段階から決まるレベル上限（Issue #346・D-339-1）は DB の my_pet_affection_rewards で読む。上限に届いた子は節目のボタンを出さず、なかよしの案内を出す
//  - 入浴の前にここを開く必要はない（編成を選んでいない人は、持っている子が自動で入る）
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import {
  awakeningText,
  breakMilestone,
  formatCoins,
  milestoneCostView,
  ownedMaterials,
  ownedMaterialsText,
  parseAffectionRewards,
  parseCoinValue,
  partySelectionView,
  petGrowthView,
  petName,
  saveParty,
  singleFlight,
  togglePartyMember,
  type Pet,
  type PetsState,
} from "../shared/app";
import { SHOW_MATERIALS } from "../shared/features";
import { petArt } from "../shared/petArt";
import { PetAffection } from "./PetAffection";

export function PetsScreen({ supabase, session }: { supabase: SupabaseClient; session: Session }) {
  const userId = session.user.id;
  const [view, setView] = useState<"growth" | "party" | "affection">("growth");
  const [state, setState] = useState<PetsState | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  // 選んでいる途中の編成。null は、いまの編成のまま
  const [draft, setDraft] = useState<string[] | null>(null);
  const [exclusive] = useState(singleFlight);
  const loadRequest = useRef(0);

  const load = useCallback(async (): Promise<PetsState | null> => {
    const request = ++loadRequest.current;
    const [pets, items, party, chosen, coins, materials, rewards] = await Promise.all([
      supabase
        .from("user_pets")
        .select("item_id, exp, level, milestone_cleared, awakening")
        .eq("user_id", userId)
        .order("first_user_item_id"),
      supabase.from("items").select("id, name").eq("kind", "pet"),
      supabase.rpc("my_pet_party"),
      supabase.from("user_pet_party").select("item_id").eq("user_id", userId).limit(1),
      supabase.rpc("my_coin_balance"),
      supabase.from("user_materials").select("material_id, quantity").eq("user_id", userId),
      supabase.rpc("my_pet_affection_rewards"),
    ]);
    const unlocked = rewards.error ? null : parseAffectionRewards(rewards.data);
    const failed = Boolean(pets.error || items.error || party.error || chosen.error);
    const names = new Map((items.data ?? []).map((i) => [String(i.id), String(i.name)]));
    const next: PetsState | null = failed
      ? null
      : {
          pets: ((pets.data ?? []) as Omit<Pet, "name">[]).map((p) => ({ ...p, name: petName(names, p.item_id) })),
          party: (party.data ?? []) as string[],
          partyChosen: (chosen.data ?? []).length > 0,
          balance: coins.error ? null : parseCoinValue(coins.data),
          materials: materials.error ? null : ownedMaterials(materials.data),
          levelCaps: unlocked ? Object.fromEntries(Object.entries(unlocked).map(([id, r]) => [id, r.levelCap])) : null,
        };
    // 後から始めた読み込みを、遅い応答で上書きしない
    if (request === loadRequest.current) {
      setLoadFailed(failed);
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

  const reload = () =>
    run(async () => {
      const next = await load();
      if (next) setDraft(null);
      return next ? "いまの状態を読み込みました。" : null;
    });

  const cross = (pet: Pet, milestone: number) =>
    run(() => breakMilestone(pet, milestone, () => supabase.rpc("break_pet_milestone", { p_item_id: pet.item_id, p_milestone: milestone }), load));

  const save = (selected: string[]) =>
    run(async () => {
      const result = await saveParty(selected, () => supabase.rpc("set_pet_party", { p_item_ids: selected }), load);
      if (result.saved) setDraft(null);
      return result.message;
    });

  // 表示が古いかもしれない間は、コインを使う操作と編成の保存を止める
  const disabled = busy || loadFailed;
  // 「なかよし」でなでると、好感度の段階とレベル上限が変わり、コインも増えるため、ほかの表示に戻るときはレベル上限・コインの残高・育成の状態を読み直す（Codex の指摘 PR #350・PR #352）
  const switchView = (next: "growth" | "party" | "affection") => {
    if (view === "affection" && next !== "affection")
      void run(async () => {
        await load();
        return null;
      });
    setView(next);
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">
        お湯わらし
      </Text>
      <View style={styles.views} accessibilityRole="tablist">
        <ViewTab label="育成" selected={view === "growth"} onPress={() => switchView("growth")} />
        <ViewTab label="編成" selected={view === "party"} onPress={() => switchView("party")} />
        <ViewTab label="なかよし" selected={view === "affection"} onPress={() => switchView("affection")} />
      </View>

      {message && (
        <Text style={styles.text} accessibilityLiveRegion="polite">
          {message}
        </Text>
      )}
      {busy && <Text style={styles.note}>{state ? "確かめています…" : "読み込み中…"}</Text>}
      {loadFailed && (
        <Text style={styles.text} accessibilityLiveRegion="polite">
          {!state
            ? "お湯わらしを読み込めませんでした。"
            : `${message ? "" : "いまの状態を読み込めませんでした。"}下の表示は古いかもしれません。`}
        </Text>
      )}
      {(loadFailed || state?.balance === null || state?.materials === null) && <SubButton label="読み直す" onPress={reload} disabled={busy} />}

      {state && state.pets.length === 0 && <Text style={styles.text}>お湯わらしは、まだいません。</Text>}
      {state && view === "growth" && <Growth state={state} disabled={disabled} onCross={cross} />}
      {state && view === "party" && (
        <Party state={state} selected={draft ?? state.party} disabled={disabled} onSelect={setDraft} onSave={save} />
      )}
      {state && view === "affection" && <PetAffection supabase={supabase} pets={state.pets} />}
    </ScrollView>
  );
}

function Growth({
  state,
  disabled,
  onCross,
}: {
  state: PetsState;
  disabled: boolean;
  onCross: (pet: Pet, milestone: number) => void;
}) {
  return (
    <>
      <Text style={styles.note}>
        入浴を終えると、編成の子に経験値が入ります（1 日 1 回分まで）。バトルができるまで、レベルと凸は数字だけで、ほかの効果はありません。
      </Text>
      {state.balance !== null && <Text style={styles.text}>持っているコイン: {formatCoins(state.balance)}</Text>}
      {/* 素材の所持は、凍結 D-323-3 の間は出さない（Issue #328） */}
      {SHOW_MATERIALS && <Text style={styles.text}>{ownedMaterialsText(state.materials)}</Text>}
      {state.pets.map((pet) => {
        const growth = petGrowthView(pet, state.levelCaps?.[pet.item_id]);
        const cost =
          growth.milestone && milestoneCostView(growth.milestone.cost, state.balance, growth.milestone.materials, state.materials);
        return (
          <View key={pet.item_id} style={styles.card}>
            <PetHeader pet={pet} />
            <View style={styles.bar}>
              <View style={[styles.barFill, { width: `${growth.ratio * 100}%` }]} />
            </View>
            <Text style={styles.text}>{growth.text}</Text>
            <Text style={styles.text}>{awakeningText(pet)}</Text>
            {growth.milestone && cost && (
              <>
                <Text style={styles.text}>{cost.text}</Text>
                {cost.materials?.map((line) => (
                  <Text key={line} style={styles.text}>
                    {line}
                  </Text>
                ))}
                {cost.materials && (
                  <Text style={styles.note}>
                    {SHOW_MATERIALS
                      ? "節目のコインと素材の数は仮のものです。素材は「お店」の「素材」で買えます。"
                      : "節目のコインと素材の数は仮のものです。"}
                  </Text>
                )}
                <SubButton
                  label={
                    cost.materials
                      ? `素材と ${formatCoins(growth.milestone.cost)} コインで Lv${growth.milestone.level} を超える`
                      : `${formatCoins(growth.milestone.cost)} コインで Lv${growth.milestone.level} を超える`
                  }
                  spokenPrefix={pet.name}
                  onPress={() => growth.milestone && onCross(pet, growth.milestone.level)}
                  disabled={disabled || !cost.canPay}
                />
              </>
            )}
          </View>
        );
      })}
    </>
  );
}

function Party({
  state,
  selected,
  disabled,
  onSelect,
  onSave,
}: {
  state: PetsState;
  selected: string[];
  disabled: boolean;
  onSelect: (next: string[]) => void;
  onSave: (selected: string[]) => void;
}) {
  const selection = partySelectionView(selected, state.party);
  const partyNames = state.party.map((id) => state.pets.find((p) => p.item_id === id)?.name ?? "お湯わらし").join("・");
  return (
    <>
      <Text style={styles.text}>いまの編成: {partyNames || "なし"}</Text>
      <Text style={styles.note}>
        {state.partyChosen
          ? "入浴の経験値は、編成の子に入ります。"
          : "まだ選んでいないので、持っている子が自動で入っています。このままでも経験値は入ります。自分で選ぶと、新しく来た子は自動では入りません。"}
      </Text>
      {state.pets.map((pet) => {
        const checked = selected.includes(pet.item_id);
        // 上限まで選んだら、ほかの子は押せない（4 体目を選べない）
        const locked = disabled || (!checked && togglePartyMember(selected, pet.item_id).length === selected.length);
        return (
          <Pressable
            key={pet.item_id}
            onPress={() => onSelect(togglePartyMember(selected, pet.item_id))}
            disabled={locked}
            accessibilityRole="checkbox"
            accessibilityState={{ checked, disabled: locked }}
            accessibilityLabel={`${pet.name}、レベル ${pet.level}`}
            style={[styles.card, checked && styles.cardChecked, locked && styles.dim]}
          >
            <PetHeader pet={pet} />
            <Text style={styles.text}>{checked ? "✓ 選んでいます" : "選んでいません"}</Text>
          </Pressable>
        );
      })}
      {state.pets.length > 0 && (
        <>
          <Text style={styles.text} accessibilityLiveRegion="polite">
            {selection.text}
          </Text>
          <SubButton label="この編成にする" onPress={() => onSave(selected)} disabled={disabled || !selection.canSave} />
        </>
      )}
    </>
  );
}

function PetHeader({ pet }: { pet: Pet }) {
  const art = petArt[pet.item_id];
  return (
    <View style={styles.header}>
      {art && <Image source={art} style={styles.art} resizeMode="contain" accessible accessibilityLabel={`${pet.name}の絵`} />}
      <View style={styles.headerText}>
        <Text style={styles.name}>{pet.name}</Text>
        <Text style={styles.text}>Lv{pet.level}</Text>
      </View>
    </View>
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

/** 入浴の開始のボタン（塗りつぶし）より目立たせない、枠線のボタン */
function SubButton({
  label,
  spokenPrefix,
  onPress,
  disabled,
}: {
  label: string;
  spokenPrefix?: string;
  onPress: () => void;
  disabled: boolean;
}) {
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
  container: { padding: 24, paddingBottom: 64, gap: 12, backgroundColor: "#fff" },
  title: { fontSize: 24, fontWeight: "bold" },
  text: { fontSize: 16, color: "#222" },
  note: { fontSize: 14, color: "#555" },
  bold: { fontWeight: "bold" },
  views: { flexDirection: "row", gap: 8 },
  viewTab: { flex: 1, alignItems: "center", justifyContent: "center", minHeight: 48, padding: 12, borderBottomWidth: 1, borderColor: "#ddd" },
  viewTabSelected: { borderBottomWidth: 3, borderColor: "#d9633b" },
  card: { gap: 8, padding: 12, borderWidth: 1, borderColor: "#999", borderRadius: 12 },
  cardChecked: { borderColor: "#222", backgroundColor: "#f6f3ef" },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  headerText: { flex: 1 },
  art: { width: 72, height: 72 },
  name: { fontSize: 18, fontWeight: "bold", color: "#222" },
  bar: { height: 8, borderRadius: 4, overflow: "hidden", backgroundColor: "#ddd" },
  barFill: { height: 8, backgroundColor: "#8a5a3c" },
  button: { alignItems: "center", justifyContent: "center", minHeight: 48, padding: 12, borderWidth: 1, borderColor: "#222", borderRadius: 8 },
  dim: { opacity: 0.6 },
});
