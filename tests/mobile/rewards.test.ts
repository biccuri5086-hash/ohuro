import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// アプリのごほうびの表示（Issue #344・D-337-1・D-337-2）の検査。
// ルートの Vitest からは mobile/ の TypeScript を読み込まず、ファイルの中身を文字列として確かめる（tests/mobile/shared.test.ts と同じ理由）。
// 文言と、DB の結果の読み方は tests/unit/app-rewards.test.ts で確かめる。DB 側の判定・付与は tests/db/on-time-bonus.test.ts・monthly-stamp.test.ts

const mobileDir = fileURLToPath(new URL("../../mobile/", import.meta.url));
const read = (rel: string) => readFileSync(join(mobileDir, rel), "utf8");
const bath = read("src/screens/BathScreen.tsx");
const entry = read("src/shared/rewards.ts");
/** コメントを除いたコード（コメントの説明の語で、文言の検査を外さないため） */
const code = (src: string) => src.replace(/\/\/[^\n]*|\/\*\*[^\n]*|\{\/\*[^\n]*\*\/\}/g, "");

describe("時間通りボーナスの表示（#344・D-337-1）", () => {
  const loadCoins = bath.slice(bath.indexOf("const loadCoins ="), bath.indexOf("const loadExp ="));

  it("完了した記録に付いた台帳の行（もらったコインと同じ読み込み）から、共有の関数で量を取り出すだけ", () => {
    expect(loadCoins).toMatch(/\.from\("coin_ledger"\)\.select\("amount, reason"\)\.eq\("user_id", userId\)\.eq\("bath_record_id", recordId\)/);
    expect(loadCoins).toContain("onTimeBonusMessageFromLedger(earned.data ?? [])");
    // 予定・開始の時刻からアプリで判定しない
    expect(loadCoins).not.toMatch(/planned_at|started_at|computeDelayMinutes/);
  });

  it("付いた日だけ出す（null のときは何も描かない）。次の入浴を始めたら消す", () => {
    expect(bath).toMatch(/\{onTimeMessage && \(/);
    expect(bath).toContain("setOnTimeMessage(null);");
    expect(bath.indexOf("{onTimeMessage && (")).toBeGreaterThan(bath.indexOf('label="いまからおふろに入る"'));
  });

  it("付かなかった日の文（「遅れた」「間に合わなかった」など）を出さない", () => {
    for (const word of ["遅れ", "間に合", "遅刻", "残念", "逃し"]) expect(code(bath)).not.toContain(word);
  });
});

describe("月のスタンプカードの表示（#344・D-337-2）", () => {
  const loadStamp = bath.slice(bath.indexOf("const loadStamp ="), bath.indexOf("const generation ="));

  it("本人の今月のスタンプカードを DB の関数で読むだけ（書き込まない）", () => {
    expect(loadStamp).toContain('supabase.rpc("my_monthly_stamp_card")');
    expect(loadStamp).toContain("parseMonthlyStampCard(data)");
    expect(loadStamp).not.toMatch(/\.(insert|update|upsert|delete)\(/);
  });

  it("待たずに読み、失敗しても入浴の操作を止めない", () => {
    expect(bath).toContain("void loadStamp();");
    expect(bath).not.toMatch(/await loadStamp/);
    expect(loadStamp).not.toMatch(/setLoadFailed|setLoaded|setBusy/);
    expect(bath).toMatch(/\{stampFailed && <Text style=\{styles\.note\}>\{REWARD_TEXT\.stampCardFailed\}<\/Text>\}/);
  });

  it("「今月 N 回」と届いた節目のスタンプだけを出す（共有の monthlyStampLines の結果だけを描く）", () => {
    const card = bath.slice(bath.indexOf("function StampCard("), bath.indexOf("const styles ="));
    expect(card).toContain("monthlyStampLines(card)");
    expect(card).not.toMatch(/card\.count|card\.reached|threshold|amount/);
    expect(bath.indexOf("{stampCard && <StampCard")).toBeGreaterThan(bath.indexOf('label="いまからおふろに入る"'));
  });

  it("急がせる・あきらめさせる表示を出さない（月末・残り・あと○回 など）。日付を計算しない", () => {
    for (const word of ["月末", "あと", "残り", "もう無理", "急", "今すぐ", "途切"]) expect(code(bath)).not.toContain(word);
    expect(bath).not.toMatch(/new Date\(|getDate\(|daysInMonth/);
  });

  it("節目の回数・量をアプリに書かない", () => {
    expect(code(bath)).not.toMatch(/\b(3|5|7|10)\s*回/);
    expect(code(bath)).not.toMatch(/\b(500|2,?000|4,?500)\b/);
  });
});

describe("共有の入口（#344）", () => {
  it("アプリの入口は src/lib/app/rewards を読み込み、アプリ側にコピーしない", () => {
    expect(entry).toContain('from "../../../src/lib/app/rewards"');
    expect(bath).toContain('from "../shared/rewards"');
    for (const fn of ["onTimeBonusMessageFromLedger", "parseMonthlyStampCard", "monthlyStampLines"]) {
      expect(bath).not.toMatch(new RegExp(`function ${fn}\\b`));
    }
    expect(bath).not.toMatch(/const REWARD_TEXT/);
  });
});
