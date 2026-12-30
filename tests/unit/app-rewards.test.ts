import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ON_TIME_BONUS_REASON,
  REWARD_TEXT,
  monthlyStampLines,
  onTimeBonusFromLedger,
  onTimeBonusMessageFromLedger,
  parseMonthlyStampCard,
} from "@/lib/app/rewards";
import { COIN_REASON_BATH_FINISH, COIN_REASON_ON_TIME_BONUS, COIN_REASON_PHOTO_BONUS } from "@/lib/game/coins";

// アプリのごほうびの表示（Issue #344・D-337-1・D-337-2）。量・回数はサーバーの結果をそのまま出すだけで、アプリで決めない

/** 責める・急がせる・あきらめさせる・効果を断定する語（beh-ethics-checker の基準 1・3・5） */
const FORBIDDEN_WORDS = [
  "遅れ",
  "遅刻",
  "間に合",
  "サボ",
  "残念",
  "損",
  "急",
  "今すぐ",
  "あと",
  "残り",
  "月末",
  "まで",
  "もう無理",
  "途切",
  "科学的",
  "必ず",
  "効果",
];

const bath = { amount: 1000, reason: COIN_REASON_BATH_FINISH };
const photo = { amount: 250, reason: COIN_REASON_PHOTO_BONUS };

describe("時間通りボーナスの表示（D-337-1）", () => {
  it("台帳の理由はサーバーの設定値と同じ", () => {
    expect(ON_TIME_BONUS_REASON).toBe(COIN_REASON_ON_TIME_BONUS);
  });

  it("その入浴に on_time_bonus の行があるときだけ、「時間通りボーナス」と台帳の量を出す", () => {
    expect(onTimeBonusMessageFromLedger([bath, { amount: 200, reason: COIN_REASON_ON_TIME_BONUS }])).toBe(
      "時間通りボーナス: 200 コイン",
    );
    expect(onTimeBonusMessageFromLedger([bath, photo, { amount: "200", reason: COIN_REASON_ON_TIME_BONUS }])).toBe(
      "時間通りボーナス: 200 コイン",
    );
  });

  it("量はサーバーの行の値をそのまま出す（アプリに量を持たない。どんな量でもその値を出す）", () => {
    for (const amount of [1, 137, 200, 4321]) {
      expect(onTimeBonusFromLedger([{ amount, reason: COIN_REASON_ON_TIME_BONUS }])).toBe(amount);
    }
    expect(onTimeBonusMessageFromLedger([{ amount: 1234, reason: COIN_REASON_ON_TIME_BONUS }])).toBe("時間通りボーナス: 1,234 コイン");
  });

  it("付かない日（行が無い）は何も出さない（null）", () => {
    expect(onTimeBonusMessageFromLedger([])).toBeNull();
    expect(onTimeBonusMessageFromLedger([bath])).toBeNull();
    expect(onTimeBonusMessageFromLedger([bath, photo])).toBeNull();
  });

  it("量が読めない・0 以下なら出さない（付いていない量を出さない）", () => {
    expect(onTimeBonusMessageFromLedger([{ amount: null, reason: COIN_REASON_ON_TIME_BONUS }])).toBeNull();
    expect(onTimeBonusMessageFromLedger([{ amount: "abc", reason: COIN_REASON_ON_TIME_BONUS }])).toBeNull();
    expect(onTimeBonusMessageFromLedger([{ amount: 0, reason: COIN_REASON_ON_TIME_BONUS }])).toBeNull();
  });
});

describe("月のスタンプカードの表示（D-337-2）", () => {
  const row = (threshold: number, awarded: boolean, bath_count: unknown = 5) => ({
    month: "2026-12-01",
    bath_count,
    threshold,
    amount: 999,
    awarded,
  });

  it("DB の回数と、awarded が true の節目だけをそのまま使う（アプリで数えない・判定しない）", () => {
    expect(parseMonthlyStampCard([row(3, true), row(5, true), row(7, false), row(10, false)])).toEqual({ count: 5, reached: [3, 5] });
    // 回数が節目に届いていても、DB が付いていないと言えばスタンプにしない（アプリで判定しない）
    expect(parseMonthlyStampCard([row(3, false, 4), row(5, false, 4)])).toEqual({ count: 4, reached: [] });
    // 節目の回数もアプリに持たない（DB が返した値を使う）
    expect(parseMonthlyStampCard([row(2, true, "2"), row(6, false, "2")])).toEqual({ count: 2, reached: [2] });
  });

  it("形が読めないときは null（0 回と取り違えない）", () => {
    for (const bad of [null, undefined, [], {}, "x", [null], [row(3, true, null)], [{ ...row(3, true), awarded: "true" }], [row(3, true, 5), row(5, false, 6)]]) {
      expect(parseMonthlyStampCard(bad)).toBeNull();
    }
  });

  it("「今月 N 回」と届いた節目のスタンプだけを出し、量・次の節目・月末までの日数は出さない", () => {
    const card = parseMonthlyStampCard([row(3, true, 7), row(5, true, 7), row(7, true, 7), row(10, false, 7)]);
    expect(card).not.toBeNull();
    const lines = monthlyStampLines(card!);
    expect(lines).toEqual({ title: "今月のスタンプカード", count: "今月 7 回", stamps: ["3 回 ✓", "5 回 ✓", "7 回 ✓"] });
    const all = [lines.title, lines.count, ...lines.stamps].join("\n");
    expect(all).not.toContain("10");
    expect(all).not.toContain("999");
    expect(all).not.toMatch(/コイン/);
  });

  it("0 回でも責めない（「今月 0 回」だけ）", () => {
    const lines = monthlyStampLines({ count: 0, reached: [] });
    expect(lines).toEqual({ title: "今月のスタンプカード", count: "今月 0 回", stamps: [] });
  });
});

describe("文言（REWARD_TEXT の 1 か所）", () => {
  const texts = [
    REWARD_TEXT.onTimeBonus(200),
    REWARD_TEXT.stampCardTitle,
    REWARD_TEXT.stampCount(3),
    REWARD_TEXT.stampReached(3),
    REWARD_TEXT.stampCardFailed,
  ];

  it("責める・急がせる・効果を断定する語を使わない", () => {
    for (const text of texts) for (const word of FORBIDDEN_WORDS) expect(text, `${text} / ${word}`).not.toContain(word);
  });

  it("文言のファイルに報酬の量・節目の数・付かなかった日の文を書かない", () => {
    const src = readFileSync(join(process.cwd(), "src/lib/app/rewards.ts"), "utf8");
    const code = src.replace(/\/\/[^\n]*|\/\*\*[^\n]*/g, "");
    expect(code).not.toMatch(/COIN_REWARD|lib\/game/);
    expect(code).not.toMatch(/\b(200|500|1,?000|2,?000|4,?500)\b/);
    for (const word of FORBIDDEN_WORDS) expect(code, word).not.toContain(word);
  });
});
