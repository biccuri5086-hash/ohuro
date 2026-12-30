// アプリの好感度（なかよし度）の表示と、なでる・選ぶ操作の後の流れ（Issue #334・D-329-1）
import { describe, expect, it } from "vitest";
import {
  affectionErrorMessage,
  affectionStageView,
  buddyText,
  parseAffectionState,
  saveBuddy,
  TOUCH_GUIDE_TEXT,
  touchCoinGuideText,
  touchCoinText,
  touchGuideText,
  TOUCH_HEART_DURATION_MS,
  touchPet,
  type AffectionState,
} from "@/lib/app/affection";

const YUNO = "pet_yunosuke";
const stateOf = (over: Partial<AffectionState> = {}): AffectionState => ({
  stages: { [YUNO]: 1 },
  buddy: YUNO,
  buddyChosen: false,
  touchesLeft: { [YUNO]: 5 },
  ...over,
});
const NETWORK = () => Promise.reject(new TypeError("Network request failed"));

describe("状態の読み取り", () => {
  it("my_pet_affection と my_affection_status の結果から作る。なでる残りの回数はお湯わらしごと", () => {
    expect(
      parseAffectionState(
        [
          { item_id: YUNO, stage: 2, touches_left: 0 },
          { item_id: "pet_01", stage: 1, touches_left: 5 },
        ],
        [{ bath_buddy: YUNO, buddy_chosen: true }],
      ),
    ).toEqual({ stages: { [YUNO]: 2, pet_01: 1 }, buddy: YUNO, buddyChosen: true, touchesLeft: { [YUNO]: 0, pet_01: 5 } });
    expect(parseAffectionState([], { bath_buddy: null, buddy_chosen: false })).toEqual({
      stages: {},
      buddy: null,
      buddyChosen: false,
      touchesLeft: {},
    });
  });

  it("読めない値（段階の範囲外・型ちがい・残りの回数が無い・状態が無い）は null", () => {
    const ok = { bath_buddy: YUNO, buddy_chosen: false };
    expect(parseAffectionState([{ item_id: YUNO, stage: 0, touches_left: 5 }], ok)).toBeNull();
    expect(parseAffectionState([{ item_id: YUNO, stage: 6, touches_left: 5 }], ok)).toBeNull();
    expect(parseAffectionState([{ item_id: YUNO, stage: 1.5, touches_left: 5 }], ok)).toBeNull();
    expect(parseAffectionState([{ item_id: YUNO, stage: 1, touches_left: -1 }], ok)).toBeNull();
    expect(parseAffectionState([{ item_id: YUNO, stage: 1, touches_left: 1.5 }], ok)).toBeNull();
    expect(parseAffectionState([{ item_id: YUNO, stage: 1 }], ok)).toBeNull();
    expect(parseAffectionState(null, ok)).toBeNull();
    expect(parseAffectionState([], null)).toBeNull();
    expect(parseAffectionState([], { ...ok, buddy_chosen: "yes" })).toBeNull();
  });
});

describe("段階の表示（数値は出さない）", () => {
  it("段階だけをハートで出し、読み上げも段階だけ", () => {
    expect(affectionStageView(1)).toEqual({ hearts: "♥♡♡♡♡", spoken: "なかよし度、ハート 5 つのうち 1 つ", isMax: false });
    expect(affectionStageView(3).hearts).toBe("♥♥♥♡♡");
    expect(affectionStageView(5)).toMatchObject({ hearts: "♥♥♥♥♥", isMax: true });
    expect(affectionStageView(undefined).hearts).toBe("♥♡♡♡♡");
  });

  it("案内の文に好感度の量・累計の値を出さない", () => {
    const texts = [
      TOUCH_GUIDE_TEXT,
      touchGuideText(5),
      touchGuideText(0),
      buddyText(stateOf(), "ゆのすけ"),
      buddyText(stateOf({ buddyChosen: true }), "ゆのすけ"),
    ];
    for (const text of texts) expect(text).not.toMatch(/\+|ポイント|好感度 ?\d|\d+ ?(点|pt)/);
  });

  it("その子が上限に届いたら、責めずに明日を案内する（案内はお湯わらしごと）", () => {
    expect(touchGuideText(0)).toBe("今日は、たくさんなでてもらいました。また明日も、なでてあげてください。");
    expect(touchGuideText(1)).toBe("今日は、まだなでてあげられます。");
    expect(touchGuideText(undefined)).toBe("今日は、まだなでてあげられます。");
    expect(TOUCH_GUIDE_TEXT).toContain("1 体ずつ");
  });

  it("いっしょにお風呂に入る子: 選んでいなければ「最初に来た子」と伝える。いなければそう伝える", () => {
    expect(buddyText(stateOf(), "ゆのすけ")).toContain("まだ選んでいないので、最初に来た子です");
    expect(buddyText(stateOf({ buddyChosen: true }), "ゆのすけ")).toMatch(/^いっしょにお風呂に入る子: ゆのすけ。/);
    expect(buddyText(stateOf({ buddy: null }), null)).toBe("いっしょにお風呂に入る子は、まだいません。");
  });
});

describe("なでる操作", () => {
  const reloadTo = (state: AffectionState | null) => async () => state;

  it("増えたら、段階が上がらないときは「少し上がりました」、段階が上がったときだけハートが増えたと伝える（Issue #353）", async () => {
    const accepted = (stage: number) => async () => ({ data: [{ accepted: true, reason: null, stage, touches_left: 4 }], error: null });
    expect(await touchPet("ゆのすけ", 1, accepted(1), reloadTo(stateOf()))).toBe("ゆのすけをなでました。なかよし度が少し上がりました。");
    expect(await touchPet("ゆのすけ", 1, accepted(2), reloadTo(stateOf()))).toBe("ゆのすけをなでました。なかよし度のハートが 1 つ増えました。");
  });

  it("上限では、責めない言い方で明日を案内する", async () => {
    const limit = async () => ({ data: { accepted: false, reason: "daily_limit", stage: 1, touches_left: 0 }, error: null });
    const text = await touchPet("ゆのすけ", 1, limit, reloadTo(stateOf({ touchesLeft: { [YUNO]: 0 } })));
    expect(text).toBe("ゆのすけは、今日はもう満足そうです。また明日も、なでてあげてください。");
  });

  it("その子がもう最大なら、いちばんのなかよしだと伝える（回数の上限の文とは分ける）", async () => {
    const max = async () => ({ data: { accepted: false, reason: "max_reached", stage: 5, touches_left: 5 }, error: null });
    expect(await touchPet("ゆのすけ", 5, max, reloadTo(stateOf()))).toBe("ゆのすけとは、もういちばんのなかよしです。");
  });

  it("拒否・通信エラーでは、増えたとも増えなかったとも断定しない。読み直せなければ読み直すよう案内する", async () => {
    const fail = (message: string) => async () => ({ data: null, error: { message } });
    expect(await touchPet("ゆのすけ", 1, fail("pet not owned"), reloadTo(stateOf()))).toBe("このお湯わらしは見つかりませんでした。");
    expect(await touchPet("ゆのすけ", 1, NETWORK, reloadTo(stateOf()))).toBe("うまく届いたか分かりませんでした。いまの状態を読み直しました。");
    expect(await touchPet("ゆのすけ", 1, NETWORK, reloadTo(null))).toContain("「読み直す」を押して確かめてください。");
  });

  it("どの文にも、下がる・減る・責める言い方が無い", async () => {
    const texts = [
      await touchPet("ゆのすけ", 1, async () => ({ data: { accepted: false, reason: "daily_limit", stage: 1, touches_left: 0 }, error: null }), reloadTo(stateOf())),
      touchGuideText(0),
      affectionErrorMessage("pet not owned")!,
      affectionErrorMessage("not authenticated")!,
    ];
    for (const text of texts) for (const word of ["下が", "減", "サボ", "残念", "ダメ", "今すぐ", "急い"]) expect(text).not.toContain(word);
  });
});

describe("なでるのコイン（Issue #347・D-337-3）", () => {
  const reloadTo = (state: AffectionState | null) => async () => state;
  const accepted = (coins: number, left: number, stage = 1) => async () => ({
    data: [{ accepted: true, reason: null, stage, touches_left: 4, coins, coin_touches_left: left }],
    error: null,
  });

  it("my_touch_coins_left の結果を渡すと、今日あと何回かを状態に入れる。読めない値なら null", () => {
    const rows = [{ item_id: YUNO, stage: 1, touches_left: 5 }];
    const ok = { bath_buddy: YUNO, buddy_chosen: false };
    expect(parseAffectionState(rows, ok, 3)).toEqual({ ...stateOf(), touchCoinsLeft: 3 });
    expect(parseAffectionState(rows, ok, 0)?.touchCoinsLeft).toBe(0);
    expect(parseAffectionState(rows, ok)?.touchCoinsLeft).toBeUndefined();
    for (const bad of [-1, 1.5, "3", null]) expect(parseAffectionState(rows, ok, bad)).toBeNull();
  });

  it("付いたときは「コイン +10」と今日あと何回を添える。最後の 1 回はおしまいと伝える", async () => {
    expect(await touchPet("ゆのすけ", 1, accepted(10, 2), reloadTo(stateOf()))).toBe(
      "ゆのすけをなでました。なかよし度が少し上がりました。コイン +10（今日はあと 2 回もらえます）。",
    );
    expect(await touchPet("ゆのすけ", 1, accepted(10, 0, 2), reloadTo(stateOf()))).toBe(
      "ゆのすけをなでました。なかよし度のハートが 1 つ増えました。コイン +10（今日のなでるのコインは、これでおしまいです）。",
    );
  });

  it("4 回目から（コインが付かない）は、今までどおりの文だけ。コインには触れない", async () => {
    expect(await touchPet("ゆのすけ", 1, accepted(0, 0), reloadTo(stateOf()))).toBe("ゆのすけをなでました。なかよし度が少し上がりました。");
  });

  it("その子の 1 日の上限（daily_limit）では、コインを出さない", async () => {
    const limit = async () => ({ data: { accepted: false, reason: "daily_limit", stage: 1, touches_left: 0, coins: 10, coin_touches_left: 3 }, error: null });
    expect(await touchPet("ゆのすけ", 1, limit, reloadTo(stateOf()))).not.toContain("コイン");
  });

  it("好感度が最大の子でコインが付いたときは、いちばんのなかよしの文のあとに「コイン +10」を足す（D-347-1）。付かなければ文だけ", async () => {
    const max = (coins: number, left: number) => async () => ({
      data: { accepted: false, reason: "max_reached", stage: 5, touches_left: 5, coins, coin_touches_left: left },
      error: null,
    });
    expect(await touchPet("ゆのすけ", 5, max(10, 2), reloadTo(stateOf()))).toBe(
      "ゆのすけとは、もういちばんのなかよしです。コイン +10（今日はあと 2 回もらえます）。",
    );
    expect(await touchPet("ゆのすけ", 5, max(10, 0), reloadTo(stateOf()))).toBe(
      "ゆのすけとは、もういちばんのなかよしです。コイン +10（今日のなでるのコインは、これでおしまいです）。",
    );
    expect(await touchPet("ゆのすけ", 5, max(0, 0), reloadTo(stateOf()))).toBe("ゆのすけとは、もういちばんのなかよしです。");
  });

  it("コインの量が読めない・0 以下なら何も足さない。残りが読めなければ量だけ", () => {
    expect(touchCoinText(0, 2)).toBe("");
    expect(touchCoinText(undefined, 2)).toBe("");
    expect(touchCoinText(-10, 2)).toBe("");
    expect(touchCoinText(10, undefined)).toBe("コイン +10。");
  });

  it("画面の上の案内: 今日あと何回かを出す。もらい終わっても責めず、明日を案内する。読めていなければ出さない", () => {
    expect(touchCoinGuideText(3)).toBe("なでると、コインも少しもらえます（1 回 10。今日はあと 3 回。全部の子を合わせて数えます）。");
    expect(touchCoinGuideText(0)).toBe("今日のなでるのコインは、もうもらいました。また明日もらえます。");
    expect(touchCoinGuideText(undefined)).toBeNull();
  });

  it("コインの文に、責める・焦らせる・効果を断定する言い方が無い", async () => {
    const texts = [
      touchCoinGuideText(3)!,
      touchCoinGuideText(0)!,
      touchCoinText(10, 2),
      touchCoinText(10, 0),
      await touchPet("ゆのすけ", 1, accepted(10, 0), reloadTo(stateOf())),
      await touchPet(
        "ゆのすけ",
        5,
        async () => ({ data: { accepted: false, reason: "max_reached", stage: 5, touches_left: 5, coins: 10, coin_touches_left: 1 }, error: null }),
        reloadTo(stateOf()),
      ),
    ];
    for (const text of texts)
      for (const word of ["下が", "減", "サボ", "残念", "ダメ", "今すぐ", "急い", "今のうち", "逃す", "損", "なくなる", "科学的", "必ず"])
        expect(text).not.toContain(word);
  });
});

describe("いっしょにお風呂に入る子を選ぶ", () => {
  it("読み直した状態が選んだ子なら、選べたと伝える", async () => {
    const ok = async () => ({ error: null });
    expect(await saveBuddy("pet_01", "りゅうせい", ok, async () => stateOf({ buddy: "pet_01", buddyChosen: true }))).toBe(
      "りゅうせいを、いっしょにお風呂に入る子にしました。",
    );
  });

  it("通信エラーでも、読み直して選べていれば選べたと伝える。分からなければそう伝える", async () => {
    expect(await saveBuddy("pet_01", "りゅうせい", NETWORK, async () => stateOf({ buddy: "pet_01", buddyChosen: true }))).toBe(
      "りゅうせいを、いっしょにお風呂に入る子にしました。",
    );
    expect(await saveBuddy("pet_01", "りゅうせい", NETWORK, async () => stateOf())).toBe("選べたか分かりませんでした。いまの状態を読み直しました。");
    expect(await saveBuddy("pet_01", "りゅうせい", async () => ({ error: { message: "pet not owned" } }), async () => stateOf())).toBe(
      "このお湯わらしは見つかりませんでした。",
    );
  });
});

describe("なでたときのハート（Issue #353。表示だけ）", () => {
  const reloadTo = (state: AffectionState | null) => async () => state;
  /** touchPet を呼び、文と、ハートを出す合図（onHeart）を呼んだ回数を返す */
  const touchWithHeart = async (before: number, call: () => PromiseLike<{ data?: unknown; error: { message?: string } | null }>, state: AffectionState | null = stateOf()) => {
    let hearts = 0;
    const text = await touchPet("ゆのすけ", before, call, reloadTo(state), () => {
      hearts += 1;
    });
    return { text, hearts };
  };
  const result = (over: Record<string, unknown>) => async () => ({ data: [{ accepted: true, reason: null, stage: 1, touches_left: 4, ...over }], error: null });

  it("好感度が上がったとき（段階が上がらない・上がった・コインが付いた・読み直せなかった）は、1 回だけハートを出す", async () => {
    expect(await touchWithHeart(1, result({}))).toEqual({ text: "ゆのすけをなでました。なかよし度が少し上がりました。", hearts: 1 });
    expect(await touchWithHeart(1, result({ stage: 2 }))).toEqual({ text: "ゆのすけをなでました。なかよし度のハートが 1 つ増えました。", hearts: 1 });
    expect(await touchWithHeart(1, result({ coins: 10, coin_touches_left: 2 }))).toEqual({
      text: "ゆのすけをなでました。なかよし度が少し上がりました。コイン +10（今日はあと 2 回もらえます）。",
      hearts: 1,
    });
    expect((await touchWithHeart(1, result({}), null)).hearts).toBe(1);
  });

  it("好感度が最大の子（max_reached。コインだけ付く）・その子の 1 日の上限・持っていない子・通信エラーでは出さない", async () => {
    const max = await touchWithHeart(5, result({ accepted: false, reason: "max_reached", stage: 5, coins: 10, coin_touches_left: 2 }));
    expect(max).toEqual({ text: "ゆのすけとは、もういちばんのなかよしです。コイン +10（今日はあと 2 回もらえます）。", hearts: 0 });
    const limit = await touchWithHeart(1, result({ accepted: false, reason: "daily_limit", touches_left: 0 }));
    expect(limit.hearts).toBe(0);
    expect((await touchWithHeart(1, async () => ({ data: null, error: { message: "pet not owned" } }))).hearts).toBe(0);
    expect((await touchWithHeart(1, NETWORK)).hearts).toBe(0);
    // accepted が真偽値でない（読めない）ときも出さない
    expect((await touchWithHeart(1, result({ accepted: "true" }))).hearts).toBe(0);
  });

  it("onHeart を渡さなくても、今までどおり文だけ返す", async () => {
    expect(await touchPet("ゆのすけ", 1, result({}), reloadTo(stateOf()))).toBe("ゆのすけをなでました。なかよし度が少し上がりました。");
  });

  it("ハートの出ている長さは約 1 秒【仮】で、設定値として分けてある", () => {
    expect(TOUCH_HEART_DURATION_MS).toBe(1000);
  });

  it("文に、好感度の数値・効果の断定・責める言い方が無い", async () => {
    const { text } = await touchWithHeart(1, result({}));
    expect(text).not.toMatch(/[0-9０-９]/);
    for (const word of ["下が", "減", "科学的", "必ず", "サボ", "残念"]) expect(text).not.toContain(word);
  });
});
