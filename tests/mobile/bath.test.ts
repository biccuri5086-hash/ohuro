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
    expect(new Set(rpcs)).toEqual(new Set(["set_bath_plan", "record_bath_start", "record_bath_finish"]));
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

describe("ログイン後のホームとタブ（#182）", () => {
  const app = read("App.tsx");

  it("未ログイン分岐とログイン後の画面の入口を分ける", () => {
    expect(app).toMatch(/else if \(!session\) \{\s*body = <LoginScreen[^>]+\/>;\s*\} else \{\s*body = <SignedInScreens[^>]+\/>;/);
  });

  it("ホームが初期画面で、各タブを選択して切り替えられる", () => {
    expect(app).toMatch(/useState<Tab>\("ホーム"\)/);
    expect(app).toContain('["ホーム", "おふろ", "ガチャ", "マイホーム", "図鑑", "設定", "プロフィール"]');
    expect(app).toContain("onPress={() => setTab(label)}");
    expect(app).toMatch(/tab === "ホーム" \|\| tab === "おふろ" \? \(\s*<BathScreen key=\{tab\} home=\{tab === "ホーム"\}/);
    expect(app).toMatch(/tab === "プロフィール" \? \(\s*<ProfileScreen/);
    expect(app).toContain("<Text>準備中です</Text>");
    expect(app).toContain(">試作画面</Text>");
  });

  it("ホームは今日の予定と入浴開始を見本のコイン・お湯わらしより先に出す", () => {
    expect(bath).toContain('{home && <Text>今日の入浴予定');
    expect(bath).toContain('label="入浴を始める" onPress={startBath}');
    expect(bath).toContain("{homePreview.pet}（仮）");
    expect(bath).toContain("コイン残高　{homePreview.coins} 枚（仮）");
    expect(bath.indexOf("今日の入浴予定")).toBeLessThan(bath.indexOf('label="入浴を始める"'));
    expect(bath.indexOf('label="入浴を始める"')).toBeLessThan(bath.indexOf("{homePreview.pet}"));
  });
});
