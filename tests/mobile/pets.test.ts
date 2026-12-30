import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// アプリの育成・編成の画面（Issue #288）の検査。
// mobile/ の TypeScript は読み込まず、文字列として確かめる（tests/mobile/shared.test.ts と同じ理由）。
// 計算・文言・エラーの後の読み直し・二度押しの動きは tests/unit/app-pets.test.ts、DB の規則は tests/db/pet-growth.test.ts で確かめる。

const root = process.cwd();
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const pets = read("mobile/src/screens/PetsScreen.tsx");
const bath = read("mobile/src/screens/BathScreen.tsx");
const app = read("mobile/App.tsx");
const lib = read("src/lib/app/pets.ts");

describe("DB の使い方", () => {
  it("呼ぶ関数は 5 つだけで、表には直接書き込まない（レベル上限を読む my_pet_affection_rewards は Issue #346）", () => {
    const rpcs = [...pets.matchAll(/\.rpc\("([a-z_]+)"/g)].map((m) => m[1]);
    expect(new Set(rpcs)).toEqual(new Set(["my_pet_party", "my_coin_balance", "break_pet_milestone", "set_pet_party", "my_pet_affection_rewards"]));
    expect(pets).not.toMatch(/\.(insert|update|upsert|delete)\(/);
  });

  it("本人の表は user_id で絞り、費用・レベルを送らない", () => {
    for (const table of ["user_pets", "user_pet_party", "user_materials"]) {
      expect(pets).toMatch(new RegExp(`\\.from\\("${table}"\\)\\s*\\.select\\([^)]*\\)\\s*\\.eq\\("user_id", userId\\)`));
    }
    const args = [...pets.matchAll(/\.rpc\("[a-z_]+", \{([^}]*)\}\)/g)].map((m) => m[1]!.trim());
    expect(args).toEqual(["p_item_id: pet.item_id, p_milestone: milestone", "p_item_ids: selected"]);
  });
});

describe("育成の画面", () => {
  it("名前・絵・Lv・次までの経験値・凸・残高・費用と、節目のボタンを出す", () => {
    for (const part of [
      "{pet.name}</Text>",
      "Lv{pet.level}</Text>",
      "{growth.text}",
      "{awakeningText(pet)}",
      "{cost.text}",
      "cost.materials?.map(",
      "素材と ${formatCoins(growth.milestone.cost)} コインで Lv${growth.milestone.level} を超える",
      "{ownedMaterialsText(state.materials)}",
      "コインで Lv${growth.milestone.level} を超える",
      "持っているコイン: {formatCoins(state.balance)}",
      "accessibilityLabel={`${pet.name}の絵`}",
    ]) {
      expect(pets).toContain(part);
    }
  });

  it("★（レア度）を読まない・出さない", () => {
    const code = (pets + lib).replace(/^\s*(\/\/|\*|\/\*\*).*$/gm, "");
    expect(code).not.toMatch(/rarity|★|レア/);
  });

  it("送信中・表示が古いとき・足りないときは節目のボタンを押せず、二度押しも防ぐ", () => {
    expect(pets).toContain("const disabled = busy || loadFailed;");
    expect(pets).toContain("disabled={disabled || !cost.canPay}");
    expect(pets).toContain("useState(singleFlight)");
    expect(pets).toMatch(/const run = [^;]*?exclusive\(async \(\) => \{\s*setBusy\(true\);/);
  });

  it("節目・編成の操作の後は、共有の流れで読み直す", () => {
    expect(pets).toMatch(/breakMilestone\(pet, milestone, \(\) => supabase\.rpc\("break_pet_milestone", [^)]*\), load\)/);
    expect(pets).toMatch(/saveParty\(selected, \(\) => supabase\.rpc\("set_pet_party", [^)]*\), load\)/);
  });

  it("バトルができるまで数字だけと伝え、強さ・効果の断定や、責める・急かす言い方をしない", () => {
    expect(pets).toContain("バトルができるまで、レベルと凸は数字だけで、ほかの効果はありません。");
    const code = (pets + lib).replace(/^\s*(\/\/|\*|\/\*\*).*$/gm, "");
    for (const word of ["強く", "強い", "遅刻", "サボ", "怠け", "今すぐ", "急い", "科学的", "必ず", "残念"]) expect(code).not.toContain(word);
  });
});

describe("編成の画面", () => {
  it("いまの編成（自動を含む）を出し、上限まで選んだらほかの子を押せない", () => {
    expect(pets).toContain("いまの編成: {partyNames");
    expect(pets).toContain("持っている子が自動で入っています");
    expect(pets).toMatch(/const locked = disabled \|\| \(!checked && togglePartyMember\(/);
    expect(pets).toContain("disabled={disabled || !selection.canSave}");
    expect(pets).toContain("accessibilityState={{ checked, disabled: locked }}");
  });
});

describe("押しやすさ・文字の拡大", () => {
  it("押せる所の高さは 48 以上で、文字の拡大を止めない", () => {
    for (const style of ["viewTab", "button"]) expect(pets).toMatch(new RegExp(`\\b${style}: \\{[^}]*minHeight: 48`));
    expect(pets).not.toMatch(/allowFontScaling|maxFontSizeMultiplier|numberOfLines/);
  });
});

describe("行き方", () => {
  it("ログイン後の「お湯わらし」タブから開く。最初に出すのは「おふろ」のまま", () => {
    expect(app).toContain('label="お湯わらし"');
    expect(app.indexOf("<PetsScreen")).toBeGreaterThan(app.indexOf("} else if (!session) {"));
    expect(app).toMatch(/useState<Tab>\("bath"\)/);
  });

  it("入浴の開始の前に、育成・編成の選択を求めない", () => {
    expect(bath).not.toMatch(/set_pet_party|my_pet_party|break_pet_milestone|PetsScreen/);
  });
});

describe("入浴の完了でもらった経験値（BathScreen）", () => {
  const loadExp = bath.slice(bath.indexOf("const loadExp ="), bath.indexOf("const load ="));

  it("完了した記録に付いた、自分の履歴の行だけから出す", () => {
    expect(loadExp).toContain('.from("pet_exp_ledger")');
    expect(loadExp).toContain('.eq("user_id", userId)');
    expect(loadExp).toContain('.eq("bath_record_id", recordId)');
    expect(loadExp).toContain("earnedExpMessage(entry, names)");
    expect(loadExp).toContain("if (recordId === null) return setExpMessage(null);");
  });

  it("待たず、失敗しても入浴の操作と完了の表示を変えない", () => {
    expect(bath).toContain("void loadExp();");
    expect(bath).not.toMatch(/await loadExp/);
    expect(loadExp).not.toMatch(/setLoadFailed|setLoaded|setBusy|setMessage\(/);
    expect(loadExp).toContain("経験値の表示を更新できませんでした。");
  });

  it("開始・完了のボタンより下に置き、次の入浴を始めたら消す", () => {
    expect(bath.indexOf("{expMessage && (")).toBeGreaterThan(bath.indexOf('label="いまからおふろに入る"'));
    expect(bath).toMatch(/finishedRecordId\.current = null;\s*setEarnedMessage\(null\);\s*setExpMessage\(null\);/);
  });

  it("経験値の量をアプリに書かない・設定値を読み込まない", () => {
    expect(bath + pets).not.toMatch(/PET_BATH_EXP|lib\/game\/growth/);
    expect(lib).not.toContain("PET_BATH_EXP");
  });
});

describe("お湯わらしの絵", () => {
  it("元の絵（素材台帳）と、縮小した絵のハッシュが一致する", () => {
    const sha = (rel: string) => createHash("sha256").update(readFileSync(join(root, rel))).digest("hex");
    const manifest = JSON.parse(read("mobile/assets/pets/manifest.json")) as {
      itemId: string; source: string; sourceSha256: string; asset: string; sha256: string;
    }[];
    const ledger = read("art/lp2.json");
    const art = read("mobile/src/shared/petArt.ts");
    expect(manifest.length).toBe([...art.matchAll(/require\(/g)].length);
    for (const entry of manifest) {
      expect(sha(entry.source)).toBe(entry.sourceSha256);
      expect(sha(entry.asset)).toBe(entry.sha256);
      expect(ledger).toContain(entry.sourceSha256);
      expect(art).toContain(`${entry.itemId}: require("../../${entry.asset.replace("mobile/", "")}")`);
    }
  });

  it("「なかよし」から育成・編成に戻るときに、レベル上限・コインの残高と育成の状態を読み直す（Codex の指摘 PR #350・PR #352）", () => {
    expect(pets).toMatch(/if \(view === "affection" && next !== "affection"\)\s+void run\(async \(\) => \{\s+await load\(\);/);
    for (const v of ["growth", "party", "affection"]) expect(pets).toContain(`onPress={() => switchView("${v}")}`);
    expect(pets).not.toMatch(/onPress=\{\(\) => setView\(/);
  });
});
