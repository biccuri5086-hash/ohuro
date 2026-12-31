import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { earnedCoinsMessage, earnedCoinsMessageFromLedger } from "@/lib/app/coins";
import { ON_TIME_BONUS_REASON, REWARD_TEXT, monthlyStampLines, parseMonthlyStampCard } from "@/lib/app/rewards";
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
  const onTime = (amount: unknown) => ({ amount, reason: COIN_REASON_ON_TIME_BONUS });

  it("台帳の理由はサーバーの設定値と同じ", () => {
    expect(ON_TIME_BONUS_REASON).toBe(COIN_REASON_ON_TIME_BONUS);
  });

  it("ボーナスあり・写真なし: 合計の文の中に「うち時間通りボーナス」として量を入れる（別の文にしない）", () => {
    expect(earnedCoinsMessageFromLedger([bath, onTime(200)])).toBe("この入浴で 1,200 コインをもらいました（うち時間通りボーナス 200）。");
  });

  it("ボーナスあり・写真あり: 撮影ボーナスと並べて 1 つの「うち」に入れる（合計は全部の行の和）", () => {
    expect(earnedCoinsMessageFromLedger([bath, photo, onTime("200")])).toBe(
      "この入浴で 1,450 コインをもらいました（うち撮影ボーナス 250・時間通りボーナス 200）。",
    );
    // 行の順番に左右されない
    expect(earnedCoinsMessageFromLedger([onTime(200), photo, bath])).toBe(
      "この入浴で 1,450 コインをもらいました（うち撮影ボーナス 250・時間通りボーナス 200）。",
    );
  });

  it("ボーナスなし: 今までと同じ文（写真なし・写真あり）。時間通りボーナスの語を出さない", () => {
    expect(earnedCoinsMessageFromLedger([bath])).toBe("この入浴で 1,000 コインをもらいました。");
    expect(earnedCoinsMessageFromLedger([bath, photo])).toBe("この入浴で 1,250 コインをもらいました（うち撮影ボーナス 250）。");
    expect(earnedCoinsMessageFromLedger([])).toBe(earnedCoinsMessage(null));
    for (const rows of [[bath], [bath, photo], []]) expect(earnedCoinsMessageFromLedger(rows)).not.toContain("時間通り");
  });

  it("量はサーバーの行の値をそのまま出す（アプリに量を持たない。どんな量でもその値を出す）", () => {
    for (const amount of [1, 137, 200, 4321]) {
      expect(earnedCoinsMessageFromLedger([onTime(amount)])).toBe(
        `この入浴で ${amount.toLocaleString("en-US")} コインをもらいました（うち時間通りボーナス ${amount.toLocaleString("en-US")}）。`,
      );
    }
  });

  it("量が読めない行があれば、少ない合計を出さない（null）。0 の行は内訳に出さない", () => {
    expect(earnedCoinsMessageFromLedger([bath, onTime(null)])).toBeNull();
    expect(earnedCoinsMessageFromLedger([bath, photo, onTime("abc")])).toBeNull();
    expect(earnedCoinsMessageFromLedger([bath, onTime(0)])).toBe("この入浴で 1,000 コインをもらいました。");
  });

  it("文に責める・急がせる・効果を断定する語を使わない", () => {
    const text = earnedCoinsMessageFromLedger([bath, photo, onTime(200)])!;
    for (const word of FORBIDDEN_WORDS) expect(text, word).not.toContain(word);
  });
});

describe("月のスタンプカードの表示（D-337-2）", () => {
  // amount は DB の monthly_stamp_settings の値（テストではアプリの仮値と重ならない量を使い、DB の値をそのまま出すことを確かめる）
  const row = (threshold: number, awarded: boolean, bath_count: unknown = 5, amount: unknown = threshold * 111) => ({
    month: "2026-12-01",
    bath_count,
    threshold,
    amount,
    awarded,
  });

  it("DB の回数と、awarded が true の節目とその量だけをそのまま使う（アプリで数えない・判定しない）", () => {
    expect(parseMonthlyStampCard([row(3, true), row(5, true), row(7, false), row(10, false)])).toEqual({
      count: 5,
      reached: [
        { threshold: 3, amount: 333 },
        { threshold: 5, amount: 555 },
      ],
    });
    // 回数が節目に届いていても、DB が付いていないと言えばスタンプにしない（アプリで判定しない）
    expect(parseMonthlyStampCard([row(3, false, 4), row(5, false, 4)])).toEqual({ count: 4, reached: [] });
    // 節目の回数・量もアプリに持たない（DB が返した値を使う。bigint の文字列でも読む）
    expect(parseMonthlyStampCard([row(2, true, "2", "1234"), row(6, false, "2")])).toEqual({
      count: 2,
      reached: [{ threshold: 2, amount: 1234 }],
    });
    // DB の行の順番に左右されず、節目の小さい順に並べる
    expect(parseMonthlyStampCard([row(5, true, 6, 50), row(3, true, 6, 30)])?.reached).toEqual([
      { threshold: 3, amount: 30 },
      { threshold: 5, amount: 50 },
    ]);
  });

  it("形が読めないときは null（0 回・0 コインと取り違えない）", () => {
    for (const bad of [
      null,
      undefined,
      [],
      {},
      "x",
      [null],
      [row(3, true, null)],
      [{ ...row(3, true), awarded: "true" }],
      [row(3, true, 5), row(5, false, 6)],
      [row(3, true, 5, null)],
      [row(3, true, 5, "abc")],
      [row(3, true, 5, -1)],
      // 届いていない節目の量でも、読めない形なら全体を出さない
      [row(3, true, 5, 300), { ...row(5, false, 5), amount: undefined }],
    ]) {
      expect(parseMonthlyStampCard(bad)).toBeNull();
    }
  });

  it("届いた節目だけ、スタンプとその量を出す。届いていない節目の量・次の節目・月末までの日数は出さない", () => {
    const card = parseMonthlyStampCard([row(3, true, 7, 500), row(5, true, 7, 777), row(7, true, 7, 2000), row(10, false, 7, 9876)]);
    expect(card).not.toBeNull();
    const lines = monthlyStampLines(card!);
    expect(lines).toEqual({
      title: "今月のスタンプカード",
      count: "今月 7 回",
      stamps: ["3 回 ✓ 500 コイン", "5 回 ✓ 777 コイン", "7 回 ✓ 2,000 コイン"],
      spoken: "今月のスタンプカード、今月 7 回、3 回のスタンプで 500 コイン、5 回のスタンプで 777 コイン、7 回のスタンプで 2,000 コイン",
    });
    const all = [lines.title, lines.count, ...lines.stamps, lines.spoken].join("\n");
    // 届いていない節目（10 回）とその量（9,876）は出さない
    expect(all).not.toContain("10");
    expect(all).not.toMatch(/9,?876/);
  });

  it("読み上げの文に「✓」を使わず、言葉で伝える（見た目の「✓」は残す）", () => {
    const lines = monthlyStampLines({ count: 3, reached: [{ threshold: 3, amount: 500 }] });
    expect(lines.stamps).toEqual(["3 回 ✓ 500 コイン"]);
    expect(lines.spoken).not.toContain("✓");
    expect(lines.spoken).toContain("3 回のスタンプで 500 コイン");
  });

  it("0 回でも責めない（「今月 0 回」だけ。量も出さない）", () => {
    const lines = monthlyStampLines({ count: 0, reached: [] });
    expect(lines).toEqual({ title: "今月のスタンプカード", count: "今月 0 回", stamps: [], spoken: "今月のスタンプカード、今月 0 回" });
  });
});

describe("文言（REWARD_TEXT の 1 か所）", () => {
  const texts = [
    REWARD_TEXT.stampCardTitle,
    REWARD_TEXT.stampCount(3),
    REWARD_TEXT.stampReached(3, 500),
    REWARD_TEXT.stampReachedSpoken(3, 500),
    REWARD_TEXT.stampCardFailed,
    REWARD_TEXT.stampCardReload,
  ];

  it("責める・急がせる・効果を断定する語を使わない", () => {
    for (const text of texts) for (const word of FORBIDDEN_WORDS) expect(text, `${text} / ${word}`).not.toContain(word);
  });

  it("文言のファイルに報酬の量（時間通りボーナス・スタンプの節目の量）・節目の数・付かなかった日の文を書かない", () => {
    const src = readFileSync(join(process.cwd(), "src/lib/app/rewards.ts"), "utf8");
    const code = src.replace(/\/\/[^\n]*|\/\*\*[^\n]*/g, "");
    expect(code).not.toMatch(/COIN_REWARD|lib\/game/);
    expect(code).not.toMatch(/\b(200|500|1,?000|2,?000|4,?500)\b/);
    expect(code).not.toMatch(/\b(3|5|7|10)\s*回/);
    // 時間通りボーナスの文を作る coins.ts にも、量を書かない
    const coins = readFileSync(join(process.cwd(), "src/lib/app/coins.ts"), "utf8").replace(/\/\/[^\n]*|\/\*\*[^\n]*|^\s*\*[^\n]*/gm, "");
    expect(coins).not.toMatch(/COIN_REWARD|lib\/game/);
    expect(coins).not.toMatch(/\b(200|250|500|1,?000)\b/);
    for (const word of FORBIDDEN_WORDS) expect(code, word).not.toContain(word);
  });
});
