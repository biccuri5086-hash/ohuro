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
/** 共有の文言の正本（src/lib/app/rewards.ts）の REWARD_TEXT の部分だけ */
const rewardsSrc = readFileSync(fileURLToPath(new URL("../../src/lib/app/rewards.ts", import.meta.url)), "utf8");
const rewardText = rewardsSrc.slice(rewardsSrc.indexOf("export const REWARD_TEXT"), rewardsSrc.indexOf("} as const;"));
/** 画面のうち、スタンプカードに関わる部分（読み込み・日付が変わったときの読み直し・表示・カードの部品） */
const between = (src: string, from: string, to: string) => {
  const start = src.indexOf(from);
  const end = src.indexOf(to, start + 1);
  expect(start, from).toBeGreaterThanOrEqual(0);
  expect(end, to).toBeGreaterThan(start);
  return src.slice(start, end);
};
/** コメントを除いたコード（コメントの説明の語で、文言の検査を外さないため） */
const code = (src: string) => src.replace(/\/\/[^\n]*|\/\*\*[^\n]*|\{\/\*[^\n]*\*\/\}/g, "");

describe("時間通りボーナスの表示（#344・D-337-1）", () => {
  const loadCoins = bath.slice(bath.indexOf("const loadCoins ="), bath.indexOf("const loadExp ="));
  const startBath = between(bath, "const startBath =", "const finishBath =");

  it("完了した記録に付いた台帳の行（もらったコインと同じ読み込み）から、共有の関数で合計と内訳の文を作るだけ", () => {
    expect(loadCoins).toMatch(/\.from\("coin_ledger"\)\.select\("amount, reason"\)\.eq\("user_id", userId\)\.eq\("bath_record_id", recordId\)/);
    expect(loadCoins).toContain("earnedCoinsMessageFromLedger(earned.data ?? [])");
    // 予定・開始の時刻からアプリで判定しない
    expect(loadCoins).not.toMatch(/planned_at|started_at|computeDelayMinutes/);
  });

  it("合計とは別の行で時間通りボーナスの量を出さない（合計の文の内訳「うち時間通りボーナス」だけ）", () => {
    expect(bath).not.toMatch(/onTimeMessage|setOnTimeMessage|onTimeBonusMessageFromLedger|onTimeBonus\(/);
    expect(entry).not.toContain("onTimeBonusMessageFromLedger");
    expect(code(bath)).not.toContain("時間通り");
    // もらったコインの文は 1 つの Text で出す
    expect([...bath.matchAll(/\{earnedMessage\}/g)]).toHaveLength(1);
  });

  it("次の入浴を始めたら（startBath の中で）、前の入浴のもらったコインの文（内訳を含む）を消す", () => {
    expect(startBath).toContain("finishedRecordId.current = null;");
    expect(startBath).toContain("setEarnedMessage(null);");
    // 消すのは DB が開始の記録を返した後（失敗したときは前の表示を残したまま、もう一度押せる）
    expect(startBath.indexOf("setEarnedMessage(null);")).toBeGreaterThan(startBath.indexOf('.rpc("record_bath_start"'));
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
    expect(bath).toMatch(/const load = useCallback\(async \(\) => \{[^}]*void loadStamp\(\);/);
    expect(bath).not.toMatch(/await loadStamp/);
    expect(loadStamp).not.toMatch(/setLoadFailed|setLoaded|setBusy/);
    expect(bath).toMatch(/\{stampFailed && <Text style=\{styles\.note\}>\{REWARD_TEXT\.stampCardFailed\}<\/Text>\}/);
  });

  it("読み込みに失敗したら、コインと同じく書き込み中は押せない「スタンプカードを読み直す」ボタンを出す", () => {
    expect(rewardText).toContain('stampCardReload: "スタンプカードを読み直す"');
    expect(bath).toMatch(
      /\{stampFailed && !loadFailed && <Button label=\{REWARD_TEXT\.stampCardReload\} onPress=\{\(\) => void loadStamp\(\)\} disabled=\{busy\} \/>\}/,
    );
  });

  it("入浴日（朝 4 時区切りの today）が変わったときだけ読み直す（最初の表示では二重に読まない）", () => {
    const effect = between(bath, "const stampDay = useRef(today);", "return (");
    expect(effect).toMatch(/if \(stampDay\.current === today\) return;\s*stampDay\.current = today;\s*void loadStamp\(\);/);
    expect(effect).toMatch(/\}, \[today, loadStamp\]\);/);
    // today は写真チェックと同じ usePhotoDay() の値（日付を画面で計算しない）
    expect(bath.indexOf("const today = usePhotoDay();")).toBeGreaterThanOrEqual(0);
    expect(bath.indexOf("const today = usePhotoDay();")).toBeLessThan(bath.indexOf("const stampDay = useRef(today);"));
  });

  it("「今月 N 回」と届いた節目のスタンプ・量だけを出す（共有の monthlyStampLines の結果だけを描く）", () => {
    const card = between(bath, "function StampCard(", "const styles =");
    expect(card).toContain("monthlyStampLines(card)");
    expect(card).not.toMatch(/card\.count|card\.reached|threshold|amount/);
    expect(bath.indexOf("{stampCard && <StampCard")).toBeGreaterThan(bath.indexOf('label="いまからおふろに入る"'));
  });

  it("読み上げは「✓」でなく言葉の文（REWARD_TEXT の読み上げ用の文言）を使う。見た目の「✓」は残す", () => {
    const card = between(bath, "function StampCard(", "const styles =");
    expect(card).toContain("accessibilityLabel={lines.spoken}");
    expect(card).not.toMatch(/lines\.stamps\]\.join|\.\.\.lines\.stamps/);
    expect(rewardText).toMatch(/stampReached: \(threshold: number, amount: number\) => `\$\{threshold\} 回 ✓ /);
    expect(rewardText).toMatch(/stampReachedSpoken: \(threshold: number, amount: number\) => `\$\{threshold\} 回のスタンプで /);
    const spoken = rewardText.slice(rewardText.indexOf("stampReachedSpoken:"));
    expect(spoken.slice(0, spoken.indexOf("\n"))).not.toContain("✓");
  });

  it("急がせる・あきらめさせる表示を出さない（月末・残り・あと○回 など）。日付を計算しない", () => {
    // 文言の正本（REWARD_TEXT）と、画面のスタンプカードに関わる部分を確かめる（画面のほかの「あとで」などで誤って落ちないように）
    const stampParts = [
      rewardText,
      loadStamp,
      between(bath, "const stampDay = useRef(today);", "return ("),
      between(bath, "{stampCard && <StampCard", "{/* key:"),
      between(bath, "function StampCard(", "const styles ="),
      entry,
    ];
    for (const part of stampParts) {
      expect(part.length).toBeGreaterThan(0);
      for (const word of ["月末", "あと", "残り", "もう無理", "急", "今すぐ", "途切", "次の節目", "まで"]) {
        expect(code(part), word).not.toContain(word);
      }
    }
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
