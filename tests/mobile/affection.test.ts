import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// アプリの「なかよし」（好感度。Issue #334・D-329-1）の検査。
// mobile/ の TypeScript は読み込まず、文字列として確かめる（tests/mobile/pets.test.ts と同じ理由）。
// 文言と操作の後の流れは tests/unit/app-affection.test.ts、DB の規則は tests/db/pet-affection.test.ts で確かめる。

const root = process.cwd();
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const view = read("mobile/src/screens/PetAffection.tsx");
const pets = read("mobile/src/screens/PetsScreen.tsx");
const bath = read("mobile/src/screens/BathScreen.tsx");
const lib = read("src/lib/app/affection.ts");
const code = (src: string) => src.replace(/^\s*(\/\/|\*|\/\*\*).*$/gm, "");

describe("DB の使い方", () => {
  it("呼ぶ関数は 8 つだけで、表には直接書き込まない。好感度・コインの量は送らない（開いたもの・呼び名の 3 つは Issue #346、なでるのコインの残りを読む my_touch_coins_left は Issue #347）", () => {
    const rpcs = [...view.matchAll(/\.rpc\("([a-z_]+)"/g)].map((m) => m[1]);
    expect(new Set(rpcs)).toEqual(
      new Set([
        "my_pet_affection",
        "my_affection_status",
        "my_touch_coins_left",
        "touch_pet",
        "set_bath_buddy",
        "my_pet_affection_rewards",
        "my_call_name",
        "set_call_name",
      ]),
    );
    expect(view).not.toMatch(/\.(insert|update|upsert|delete)\(/);
    expect(view).not.toMatch(/\.from\(/);
    const args = [...view.matchAll(/\.rpc\("[a-z_]+", \{([^}]*)\}\)/g)].map((m) => m[1]!.trim());
    expect(args).toEqual(["p_item_id: pet.item_id", "p_item_id: pet.item_id", "p_name: name"]);
  });

  it("好感度の数値（points）を読まない・出さない。設定値も読み込まない", () => {
    for (const src of [view, lib]) expect(code(src)).not.toMatch(/points|pet_affection_ledger|AFFECTION_(BATH|TOUCH)_/);
  });
});

describe("画面", () => {
  it("お湯わらしの画面の「なかよし」で開き、絵をタップしてなでる", () => {
    expect(pets).toContain('label="なかよし"');
    expect(pets).toContain("<PetAffection supabase={supabase} pets={state.pets} />");
    expect(view).toMatch(/onPress=\{\(\) => touch\(pet\)\}/);
    expect(view).toContain("accessibilityLabel={`${pet.name}をなでる`}");
  });

  it("なでるの案内は 1 体ごと（上限はお湯わらし 1 体ごとに数える）", () => {
    expect(view).toContain("{TOUCH_GUIDE_TEXT}");
    expect(view).toContain("{touchGuideText(state.touchesLeft[pet.item_id])}");
  });

  it("なでるのコイン（Issue #347）: 今日あと何回かを上に 1 つ出し、量や回数はアプリで決めない（DB が返した値を出すだけ）", () => {
    expect(view).toContain("touchCoinGuideText(state?.touchCoinsLeft)");
    expect(view).toContain("{coinGuide && <Text style={styles.note}>{coinGuide}</Text>}");
    expect(view).toContain("parseAffectionState(stages.data, status.data, coins.data)");
    expect(code(view)).not.toMatch(/TOUCH_COIN_|award_coins|coin_ledger/);
  });

  it("なでた後の文（最大の子でコインが付いたときの「コイン +10」も含む。D-347-1）は、共有の touchPet が DB の結果から作る", () => {
    expect(view).toContain(
      'touchPet(pet.name, state?.stages[pet.item_id], () => supabase.rpc("touch_pet", { p_item_id: pet.item_id }), load, () => showHeart(pet.item_id))',
    );
  });

  it("段階だけをハートで出し、読み上げも段階だけ", () => {
    expect(view).toContain("{stage.hearts}");
    expect(view).toContain("accessibilityLabel={stage.spoken}");
  });

  it("いっしょにお風呂に入る子を選べ、今の子が分かる", () => {
    expect(view).toContain('label="いっしょにお風呂に入る子にする"');
    expect(view).toContain("✓ いっしょにお風呂に入る子");
    expect(view).toContain("{buddyText(state, buddyName)}");
  });

  it("送信中・表示が古いときは押せず、二度押しも防ぐ", () => {
    expect(view).toContain("const disabled = busy || loadFailed;");
    expect(view).toContain("useState(singleFlight)");
    expect(view).toMatch(/const run = [^;]*?exclusive\(async \(\) => \{\s*setBusy\(true\);/);
  });

  it("責める・急かす・下がる言い方や、効果の断定をしない。バトルに結びつけない", () => {
    for (const word of ["サボ", "残念", "遅刻", "今すぐ", "急い", "科学的", "必ず", "バトル", "強く"]) expect(code(view + lib)).not.toContain(word);
    expect(view).toContain("なかよし度は下がりません。");
  });

  it("押せる所の高さは 48 以上で、文字の拡大を止めない", () => {
    for (const style of ["header", "button"]) expect(view).toMatch(new RegExp(`\\b${style}: \\{[^}]*minHeight: 48`));
    expect(view).not.toMatch(/allowFontScaling|maxFontSizeMultiplier|numberOfLines/);
  });

  it("入浴の開始の前に、なかよしの操作を求めない", () => {
    expect(bath).not.toMatch(/touch_pet|set_bath_buddy|PetAffection/);
  });
});

describe("段階ごとに開いたもの・呼び名（Issue #346・D-339-1）", () => {
  it("称号・名前のセリフ・レベル上限・ボイスとエモートの「開いた／まだ」を、その子のカードに出す", () => {
    expect(view).toContain("{rewards?.[pet.item_id] && <Rewards reward={rewards[pet.item_id]!} callName={callName ?? null} />}");
    for (const part of ["titleText(reward.title)", "callNameLineText(reward, callName)", "{levelCapText(reward)}", "unlocksText(reward).map", "{UNLOCKS_NOTE_TEXT}"]) {
      expect(view).toContain(part);
    }
  });

  it("開いたものが読めないときは、その部分だけ出さない（なでる・選ぶは止めない）", () => {
    expect(view).toContain("setRewards(unlocked.error ? null : parseAffectionRewards(unlocked.data));");
    // 開いたもの（unlocked）・呼び名（name）の失敗は、段階の読み込み（next）の失敗に含めない。なでるのコインの残り（coins）は Issue #347 で含める
    expect(view).toContain(
      "const next = stages.error || status.error || coins.error ? null : parseAffectionState(stages.data, status.data, coins.data);",
    );
  });

  it("呼び名は任意で、文字数の上限を出し、外部へ送らないことを知らせる。保存の後は読み直す", () => {
    expect(view).toContain("呼び名（なくてもかまいません）");
    expect(view).toContain("ほかのサービスへは送りません");
    expect(view).toContain("{callNameLength(nameInput)} / {CALL_NAME_MAX_LENGTH} 文字");
    expect(view).toMatch(/saveCallName\(nameInput, \(name\) => supabase\.rpc\("set_call_name", \{ p_name: name \}\), reloadName\)/);
    expect(view).toContain('autoComplete="off"');
  });

  it("呼び名をログ・外部の通信に出さない", () => {
    for (const src of [view, lib]) expect(code(src)).not.toMatch(/console\.|fetch\(|XMLHttpRequest|analytics|Sentry/);
  });

  it("育成の画面は、レベル上限を渡して、届いた子に節目のボタンを出さない", () => {
    expect(pets).toContain("petGrowthView(pet, state.levelCaps?.[pet.item_id])");
    expect(pets).toContain('supabase.rpc("my_pet_affection_rewards")');
  });

  it("入力欄の高さは 48 以上", () => {
    expect(view).toMatch(/\binput: \{[^}]*minHeight: 48/);
  });
});

describe("なでたときのハート（Issue #353。表示だけ）", () => {
  it("好感度が上がったとき（touchPet が onHeart を呼んだとき）だけ、その子のカードにハートを出す。自分で受け付けたかを判断しない", () => {
    expect(view).toContain("const showHeart = (itemId: string) => setHeart({ itemId, key: ++heartKey.current });");
    expect(view).toContain("{heart?.itemId === pet.item_id && <TouchHeart key={heart.key} reduceMotion={reduceMotion} onDone={clearHeart} />}");
    // showHeart を呼ぶのは、touchPet に渡す所だけ
    expect([...code(view).matchAll(/showHeart\(/g)]).toHaveLength(1);
    expect(code(view)).not.toMatch(/accepted|max_reached|daily_limit/);
  });

  it("React Native の Animated で、設定値の長さ（約 1 秒【仮】）の間に上へ動きながら消える。新しい依存・絵の素材を使わない", () => {
    expect(view).toMatch(/import \{[^}]*\bAnimated\b[^}]*\} from "react-native";/);
    expect(view).toContain("duration: TOUCH_HEART_DURATION_MS");
    expect(view).toContain("useNativeDriver: true");
    expect(view).toContain("outputRange: [1, 0]");
    expect(view).toContain("translateY");
    expect(view).toContain('<Text style={styles.touchHeartText}>♥</Text>');
    const imports = [...view.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(imports)).toEqual(new Set(["@supabase/supabase-js", "react", "react-native", "../shared/app", "../shared/petArt"]));
  });

  it("動きを減らす設定を読み、変わったら追う。オンなら動かさずに出して、同じ長さで消すだけ。読めるまでは動かさない", () => {
    expect(view).toContain("AccessibilityInfo.isReduceMotionEnabled()");
    expect(view).toContain('AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion)');
    expect(view).toContain("subscription.remove()");
    expect(view).toContain("const [reduceMotion, setReduceMotion] = useState(true);");
    expect(view).toMatch(/if \(reduceMotion\) \{\s*const timer = setTimeout\(onDone, TOUCH_HEART_DURATION_MS\);\s*return \(\) => clearTimeout\(timer\);\s*\}/);
    expect(view).toMatch(/const motion = reduceMotion\s*\? null/);
  });

  it("ハートは読み上げず（文で伝える）、押す操作を邪魔しない。好感度の数値は出さない", () => {
    expect(view).toContain('pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"');
    for (const src of [view, lib]) expect(code(src)).not.toMatch(/points/);
  });
});
