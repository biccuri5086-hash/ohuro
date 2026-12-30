import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// アプリの入浴の記録（Issue #138）の検査。
// ルートの Vitest からは mobile/ の TypeScript を読み込まず、ファイルの中身を文字列として確かめる（tests/mobile/shared.test.ts と同じ理由）。
// DB 側の規則（時刻をサーバーで決める・本人以外は読み書きできない）は tests/db/bath-records.test.ts で確かめる。

const mobileDir = fileURLToPath(new URL("../../mobile/", import.meta.url));
const read = (rel: string) => readFileSync(join(mobileDir, rel), "utf8");
const bath = read("src/screens/BathScreen.tsx");

describe("入浴の記録の画面（#138）", () => {
  it("書き込みは DB の関数（set_bath_plan・record_bath_start・record_bath_finish）と予定の削除だけ", () => {
    const rpcs = [...bath.matchAll(/\.rpc\("([a-z_]+)"/g)].map((m) => m[1]);
    // my_coin_balance は本人の残高を読むだけ（#271）
    expect(new Set(rpcs)).toEqual(new Set(["set_bath_plan", "record_bath_start", "record_bath_finish", "my_coin_balance"]));
    expect(bath).not.toMatch(/\.(insert|update|upsert)\(/);
    const deletes = [...bath.matchAll(/\.from\("([a-z_]+)"\)\.delete\(\)/g)].map((m) => m[1]);
    expect(deletes).toEqual(["bath_plans"]);
  });

  it("アプリから時刻を送らない（関数に渡すのは予定時刻の文字列・時間帯の名前・記録の ID だけ）", () => {
    const args = [...bath.matchAll(/\.rpc\("[a-z_]+", \{([^}]*)\}\)/g)].map((m) => m[1]!.trim());
    expect(args).toEqual([
      "p_planned_time: time, p_time_zone: deviceTimeZone()",
      "p_time_zone: deviceTimeZone()",
      "p_record_id: String(recordId)",
    ]);
    expect(bath).not.toMatch(/new Date\(/);
    expect(bath).not.toMatch(/toISOString\(/);
  });

  it("既に記録済みかどうかは、端末の時計ではなく返ってきた記録の ID で判定する", () => {
    expect(bath).toMatch(/knownIds\.has\(String\(/);
    expect(bath).not.toContain("created_at");
  });

  it("初期読み込みが終わるまで操作できない", () => {
    expect(bath).toMatch(/const disabled = !loaded \|\| busy;/);
    expect(bath).toMatch(/if \(!loaded \|\| busy\) return;/);
  });

  it("書き込みの後の読み直しに失敗しても、成功のメッセージで隠さず「再読み込み」を出す（Codex の指摘 #145）", () => {
    expect(bath).toMatch(/async function reloadAfterWrite\(done: string\)/);
    expect(bath).toContain("画面を更新できませんでした");
    expect(bath).toMatch(/\{loadFailed && <Button label="再読み込み"/);
    // 書き込みの後は await load() の戻り値を捨てずに reloadAfterWrite を通す
    expect(bath.match(/return reloadAfterWrite\(/g)?.length).toBe(4);
    // 開始の記録は DB が返した行をすぐ画面に反映する（読み直しに失敗しても完了ボタンを出せる）
    expect(bath).toMatch(/if \(!already\) setRecords\(\(prev\) => \[row, \.\.\.prev\]\)/);
  });

  it("アプリに戻ったときに読み直す（開いたままの古い「入浴中」で、次の入浴を始められなくならない。#285）", () => {
    expect(bath).toMatch(/AppState\.addEventListener\("change"[\s\S]{0,160}state === "active" && !writing\.current\) void load\(\)/);
  });

  it("書き込みの前に始めた読み込みが遅れて届いても、記録を古い状態に戻さない（#292 の指摘）", () => {
    expect(bath).toMatch(/const current = \+\+generation\.current;/);
    expect(bath).toMatch(/writing\.current = true;\s*generation\.current\+\+;/);
    expect(bath).toMatch(/if \(latest\) \{\s*setLoadFailed\(false\);\s*setPlannedTime\(planned\);\s*setRecords\(rows\);/);
  });

  it("責める言い方・効果の断定をしない", () => {
    for (const word of ["遅刻", "サボ", "怠け", "科学的", "必ず"]) expect(bath).not.toContain(word);
    expect(bath).toContain("formatDelay(");
    expect(bath).toContain("記録は自己申告です。");
  });

  it("計算・表示の処理は src/lib/app/bath.ts を共有し、アプリ側にコピーしない", () => {
    expect(read("src/shared/app.ts")).toContain('from "../../../src/lib/app/bath"');
    for (const fn of ["computeDelayMinutes", "formatDelay", "parsePlannedTime", "findOpenRecord"]) {
      expect(bath).not.toMatch(new RegExp(`function ${fn}\\b`));
    }
  });
});

describe("コインの表示（#271）", () => {
  const loadCoins = bath.slice(bath.indexOf("const loadCoins ="), bath.indexOf("const load ="));

  it("残高は本人の残高の関数、もらったコインは完了した記録の台帳の行から読む", () => {
    expect(loadCoins).toContain('.rpc("my_coin_balance")');
    expect(loadCoins).toMatch(/\.from\("coin_ledger"\)\.select\("amount, reason"\)\.eq\("user_id", userId\)\.eq\("bath_record_id", recordId\)/);
    expect(loadCoins).toContain("earnedCoinsMessageFromLedger(earned.data ?? [])");
    expect(bath).toContain("finishedRecordId.current = String(row.id);");
  });

  it("報酬の量をアプリに書かない・設定値を読み込まない", () => {
    const coins = readFileSync(join(process.cwd(), "src/lib/app/coins.ts"), "utf8");
    for (const code of [bath, coins, read("src/shared/app.ts")]) {
      expect(code).not.toMatch(/COIN_REWARD|lib\/game\/coins/);
      expect(code.replace(/\/\/[^\n]*|\/\*\*[^\n]*/g, "")).not.toMatch(/\b1,?000\b/);
    }
  });

  it("コインの読み込みを待たず、失敗しても入浴の操作と「再読み込み」の流れを変えない", () => {
    expect(bath).toMatch(/const load = useCallback\(async \(\) => \{\s*void loadCoins\(\);/);
    expect(bath).not.toMatch(/await loadCoins/);
    expect(loadCoins).not.toMatch(/setLoadFailed|setLoaded|setBusy/);
    expect(bath).toMatch(/if \(plan\.error \|\| recs\.error\) \{/);
    expect(bath).toMatch(/const disabled = !loaded \|\| busy;/);
  });

  it("残高が読めないときは 0 と出さず、読み直せる", () => {
    expect(bath).toMatch(/\{balance !== null && <Text/);
    expect(bath).toContain("コインの表示を更新できませんでした。入浴の記録はそのまま使えます。");
    expect(bath).toMatch(/\{coinsFailed && !loadFailed && <Button label="コインを読み直す"/);
  });

  it("コインの表示は開始・完了のボタンより下に置く（ボタンの位置を変えない）", () => {
    const start = bath.indexOf('label="入浴を始める"');
    expect(start).toBeGreaterThan(0);
    for (const part of ["{earnedMessage && (", "{balance !== null &&", "{coinsFailed &&"]) expect(bath.indexOf(part)).toBeGreaterThan(start);
  });
});

describe("レベルのごほうびの表示（#318）", () => {
  const loadReward = bath.slice(bath.indexOf("const loadReward ="), bath.indexOf("const generation ="));

  it("この画面で完了した記録で渡った分だけを、本人の台帳から読む。量はアプリに書かない", () => {
    expect(loadReward).toMatch(/if \(recordId === null\) return setRewardMessage\(null\);/);
    expect(loadReward).toMatch(
      /\.from\("player_level_rewards"\)\s*\.select\("level, coins, yunohana"\)\s*\.eq\("user_id", userId\)\s*\.eq\("bath_record_id", recordId\)/,
    );
    expect(bath).not.toMatch(/playerLevelReward|lib\/game\/player/);
  });

  it("待たずに読み、次の入浴を始めたら消す。開始・完了のボタンより下に置く", () => {
    expect(bath).toContain("void loadReward();");
    expect(bath).not.toMatch(/await loadReward/);
    expect(loadReward).not.toMatch(/setLoadFailed|setLoaded|setBusy/);
    expect(bath).toContain("setRewardMessage(null);\n      return reloadAfterWrite(already");
    expect(bath.indexOf("{rewardMessage && (")).toBeGreaterThan(bath.indexOf('label="いまからおふろに入る"'));
  });
});

describe("App の入口（#138）", () => {
  it("ログイン後に入浴の記録の画面を最初に出す（ログイン前は出さない）", () => {
    const app = read("App.tsx");
    expect(app).toMatch(/useState<Tab>\("ホーム"\)/);
    expect(app.indexOf("<BathScreen")).toBeGreaterThan(app.indexOf("<LoginScreen"));
    expect(app.indexOf("<BathScreen")).toBeGreaterThan(app.indexOf("} else if (!session) {"));
  });
});

describe("ログイン後のホームとタブ（#182）", () => {
  const app = read("App.tsx");

  it("未ログイン分岐とログイン後の画面の入口を分ける", () => {
    expect(app).toMatch(/else if \(!session\) \{\s*body = <LoginScreen[^>]+\/>;\s*\} else \{\s*body = <SignedInScreens[^>]+\/>;/);
  });

  it("ホームが初期画面で、各入口を選択して切り替えられる", () => {
    expect(app).toMatch(/useState<Tab>\("ホーム"\)/);
    expect(app).toContain('["ホーム", "おふろ", "画面一覧"]');
    expect(app).toContain('["お湯わらし", "お店", "ガチャ", "マイホーム", "図鑑", "設定", "プロフィール"]');
    expect(app).toContain("destinations.map((label) => <Button");
    expect(app).toContain("onPress={() => setTab(label)}");
    expect(app).toMatch(/tab === "ホーム" \|\| tab === "おふろ" \? \(\s*<BathScreen home=\{tab === "ホーム"\}/);
    expect(app).toMatch(/tab === "プロフィール" \? \(\s*<ProfileScreen/);
    expect(app).toContain("<Text>準備中です</Text>");
    expect(app).toContain(">試作画面</Text>");
  });

  it("ホームは今日の予定と入浴開始を本人のコイン・お湯わらしより先に出す", () => {
    expect(bath).toContain('今日の入浴予定');
    expect(bath).toContain('label="入浴を始める" onPress={startBath}');
    const pet = read("src/screens/HomePet.tsx");
    expect(pet).toContain('.eq("user_id", userId).order("slot", { ascending: true }).limit(1)');
    expect(pet).toMatch(/if \(!error\) \{\s*if \(lead === null\) \{\s*nextName = "ゆのすけ"/);
    expect(pet).toContain('.eq("id", lead.item_id)');
    expect(pet).toContain('if (!item.error) nextName = item.data?.name ?? null');
    expect(bath).toContain("{formatCoins(balance)}");
    expect(bath.indexOf("今日の入浴予定")).toBeLessThan(bath.indexOf('label="入浴を始める"'));
    expect(bath.indexOf('label="入浴を始める"')).toBeLessThan(bath.indexOf("<HomePet supabase="));
  });
});
