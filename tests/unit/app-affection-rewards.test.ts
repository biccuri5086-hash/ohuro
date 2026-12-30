// アプリの、好感度の段階ごとに開いたもの（称号・名前のセリフ・ボイスとエモート・レベル上限）と呼び名の表示・操作（Issue #346・D-339-1）
import { describe, expect, it } from "vitest";
import {
  LEVEL_CAP_TEXT,
  UNLOCKS_NOTE_TEXT,
  callNameErrorMessage,
  callNameLength,
  callNameLineText,
  callNameProblem,
  levelCapText,
  normalizeCallName,
  parseAffectionRewards,
  parseCallName,
  saveCallName,
  titleText,
  unlocksText,
  type AffectionReward,
} from "@/lib/app/affection";
import { petErrorMessage, petGrowthView, type Pet } from "@/lib/app/pets";

const YUNO = "pet_yunosuke";
const row = (over: Record<string, unknown> = {}) => ({
  item_id: YUNO,
  stage: 1,
  level_cap: 10,
  at_level_cap: false,
  title: null,
  call_name_line: false,
  voices: 0,
  emotes: 0,
  ...over,
});
const reward = (over: Partial<AffectionReward> = {}): AffectionReward => ({
  stage: 1,
  levelCap: 10,
  atLevelCap: false,
  title: null,
  callNameLine: false,
  voices: 0,
  emotes: 0,
  ...over,
});

describe("開いたものの読み取り", () => {
  it("DB の行をお湯わらしごとにまとめる", () => {
    expect(parseAffectionRewards([row(), row({ item_id: "pet_01", stage: 5, level_cap: 50, title: "ichiban_nakayoshi", call_name_line: true, voices: 2, emotes: 2 })])).toEqual({
      [YUNO]: reward(),
      pet_01: { stage: 5, levelCap: 50, atLevelCap: false, title: "ichiban_nakayoshi", callNameLine: true, voices: 2, emotes: 2 },
    });
    expect(parseAffectionRewards([])).toEqual({});
  });

  it("読めない値があれば null（段階・上限・称号・数の範囲の外）", () => {
    for (const bad of [
      { stage: 0 },
      { stage: 6 },
      { level_cap: 15 },
      { at_level_cap: "yes" },
      { title: "unknown" },
      { voices: 3 },
      { emotes: -1 },
      { call_name_line: null },
      { item_id: 1 },
    ]) {
      expect(parseAffectionRewards([row(bad)])).toBeNull();
    }
    expect(parseAffectionRewards(null)).toBeNull();
  });
});

describe("表示", () => {
  it("称号は段階 4・5 だけ", () => {
    expect(titleText(null)).toBeNull();
    expect(titleText("nakayoshi")).toBe("称号「なかよし」");
    expect(titleText("ichiban_nakayoshi")).toBe("称号「いちばんのなかよし」");
  });

  it("上限に届いたら「なかよしになると、もっと育てられるよ」と出す。責める言い方をしない", () => {
    expect(LEVEL_CAP_TEXT).toBe("なかよしになると、もっと育てられるよ");
    expect(levelCapText(reward())).toBe("いまは Lv10 まで育てられます。");
    expect(levelCapText(reward({ atLevelCap: true }))).toBe(`いまは Lv10 まで育てられます。${LEVEL_CAP_TEXT}。`);
    for (const word of ["サボ", "残念", "足りない", "入浴して", "今すぐ", "必ず"]) expect(levelCapText(reward({ atLevelCap: true }))).not.toContain(word);
  });

  it("ボイス・専用エモートは「開いた／まだ」だけを出し、中身が無いことを添える", () => {
    expect(unlocksText(reward())).toEqual(["ボイス 1: まだ・ボイス 2: まだ", "専用エモート 1: まだ・専用エモート 2: まだ"]);
    expect(unlocksText(reward({ voices: 1, emotes: 1 }))).toEqual(["ボイス 1: 開いた・ボイス 2: まだ", "専用エモート 1: 開いた・専用エモート 2: まだ"]);
    expect(unlocksText(reward({ voices: 2, emotes: 2 }))).toEqual(["ボイス 1: 開いた・ボイス 2: 開いた", "専用エモート 1: 開いた・専用エモート 2: 開いた"]);
    expect(UNLOCKS_NOTE_TEXT).toContain("これから用意します");
  });

  it("名前のセリフは段階 2 から。呼び名があればはめこみ、無ければ呼び名なし", () => {
    expect(callNameLineText(reward(), "はなこ")).toBeNull();
    expect(callNameLineText(reward({ callNameLine: true }), "はなこ")).toBe("「はなこ、いっしょにいてくれて、うれしいな」");
    expect(callNameLineText(reward({ callNameLine: true }), null)).toBe("「いっしょにいてくれて、うれしいな」");
  });
});

describe("育成の画面のレベル上限", () => {
  const yuno: Pet = { item_id: YUNO, name: "ゆのすけ", exp: 0, level: 1, milestone_cleared: 0, awakening: 0 };

  it("上限に届いた子は節目のボタンを出さず、なかよしの案内を出す。上限を渡さなければ今までどおり", () => {
    const atCap = { ...yuno, exp: 900, level: 10, milestone_cleared: 5 };
    expect(petGrowthView(atCap, 10)).toEqual({
      ratio: 1,
      text: `Lv10 まで育ちました。${LEVEL_CAP_TEXT}。経験値は、止まっている間もたまります。`,
      milestone: null,
    });
    expect(petGrowthView(atCap, 20).milestone?.level).toBe(10);
    expect(petGrowthView(atCap).milestone?.level).toBe(10);
    expect(petGrowthView(atCap, null).milestone?.level).toBe(10);
    expect(petGrowthView({ ...yuno, exp: 120, level: 3 }, 10).text).toBe("次の Lv4 まで、あと経験値 30");
  });

  it("DB が上限で拒否したときの文言は、責めずにコインが減っていないことを伝える", () => {
    expect(petErrorMessage("level cap reached")).toBe(`${LEVEL_CAP_TEXT}。コインは減っていません。`);
  });
});

describe("呼び名", () => {
  it("前後の空白（全角も）を除き、文字数はコードポイントで数える", () => {
    expect(normalizeCallName("  はなこ　")).toBe("はなこ");
    expect(callNameLength("𠮷野")).toBe(2);
    expect(callNameProblem("あ".repeat(12))).toBeNull();
    expect(callNameProblem("あ".repeat(13))).toBe("呼び名は 12 文字までです。");
    expect(callNameProblem("は\nな")).toBe("呼び名に使えない文字が入っています。");
    expect(callNameProblem("")).toBeNull();
  });

  it("DB の拒否の文言は、入れた値を含めない", () => {
    expect(callNameErrorMessage("call name too long")).toBe("呼び名は 12 文字までです。");
    expect(callNameErrorMessage("call name invalid")).toBe("呼び名に使えない文字が入っています。");
    expect(callNameErrorMessage("other")).toBeNull();
  });

  it("my_call_name の結果を読む", () => {
    expect(parseCallName(null)).toBeNull();
    expect(parseCallName("はなこ")).toBe("はなこ");
    expect(parseCallName(1)).toBeUndefined();
    expect(parseCallName("あ".repeat(13))).toBeUndefined();
  });

  it("保存は、送る前に確かめ、読み直した呼び名で結果を決める", async () => {
    const sent: string[] = [];
    const ok = (name: string) => {
      sent.push(name);
      return Promise.resolve({ error: null });
    };
    expect(await saveCallName(" はなこ ", ok, async () => "はなこ")).toBe("呼び名を「はなこ」にしました。");
    expect(sent).toEqual(["はなこ"]);
    expect(await saveCallName("", ok, async () => null)).toBe("呼び名を消しました。呼び名なしのセリフになります。");
    expect(await saveCallName("あ".repeat(13), ok, async () => null)).toBe("呼び名は 12 文字までです。");
    expect(sent).toEqual(["はなこ", ""]);
    const rejected = () => Promise.resolve({ error: { message: "call name invalid" } });
    expect(await saveCallName("はなこ", rejected, async () => null)).toBe("呼び名に使えない文字が入っています。");
    const broken = () => Promise.reject(new Error("network"));
    expect(await saveCallName("はなこ", broken, async () => null)).toBe("保存できたか分かりませんでした。いまの呼び名を読み直しました。");
    expect(await saveCallName("はなこ", broken, async () => "はなこ")).toBe("呼び名を「はなこ」にしました。");
    expect(await saveCallName("はなこ", broken, async () => undefined)).toContain("読み込めませんでした");
  });
});
