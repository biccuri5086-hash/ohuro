import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  awakeningText,
  breakMilestone,
  earnedExpMessage,
  milestoneCostView,
  ownedMaterials,
  ownedMaterialsText,
  partySelectionView,
  petErrorMessage,
  petGrowthView,
  petName,
  saveParty,
  singleFlight,
  togglePartyMember,
  type Pet,
  type PetsState,
} from "@/lib/app/pets";

const yuno: Pet = { item_id: "pet_yunosuke", name: "ゆのすけ", exp: 0, level: 1, milestone_cleared: 0, awakening: 0 };
const stateOf = (over: Partial<PetsState> = {}): PetsState => ({
  pets: [yuno],
  party: ["pet_yunosuke"],
  partyChosen: false,
  balance: 0,
  materials: { yunohana: 0, yudama: 0, yunokessho: 0 },
  ...over,
});
const ok = async () => ({ error: null });
const fail = (message: string) => async () => ({ error: { message } });
const NETWORK = "TypeError: Network request failed";

describe("育成の表示（#288）", () => {
  it("次のレベルまでの経験値と進みを出す", () => {
    expect(petGrowthView(yuno)).toEqual({ ratio: 0, text: "次の Lv2 まで、あと経験値 50", milestone: null });
    expect(petGrowthView({ ...yuno, exp: 120, level: 3 })).toMatchObject({ ratio: 0.4, text: "次の Lv4 まで、あと経験値 30" });
  });

  it("節目に届いたら 500 コインで超えられ、たまった経験値で上がる先のレベルを出す", () => {
    expect(petGrowthView({ ...yuno, exp: 200, level: 5 })).toEqual({
      ratio: 1,
      text: "Lv5 の節目です。超えると、Lv6 に進めるようになります。",
      milestone: { level: 5, cost: 500, materials: [] },
    });
    expect(petGrowthView({ ...yuno, exp: 300, level: 5 }).text).toContain("Lv7 になります");
  });

  it("節目を超えた後は、同じ Lv5 でも次のレベルまでの表示に戻る", () => {
    expect(petGrowthView({ ...yuno, exp: 200, level: 5, milestone_cleared: 5 })).toMatchObject({
      text: "次の Lv6 まで、あと経験値 50",
      milestone: null,
    });
  });

  it("素材が要る節目（Lv10 から）では、要る素材と数を付けて超える操作を出す（#309）", () => {
    const view = petGrowthView({ ...yuno, exp: 900, level: 10, milestone_cleared: 5 });
    expect(view.text).toContain("Lv10 の節目です。超えると");
    expect(view.milestone).toEqual({ level: 10, cost: 1000, materials: [{ id: "yunohana", name: "湯の花", need: 5 }] });
    expect(petGrowthView({ ...yuno, exp: 20_000, level: 70, milestone_cleared: 65 }).milestone?.materials.map((m) => [m.name, m.need])).toEqual([
      ["湯の花", 250], ["湯玉", 75], ["湯の結晶", 18],
    ]);
    expect(petGrowthView({ ...yuno, exp: 20_000, level: 95, milestone_cleared: 90 }).milestone?.level).toBe(95);
  });

  it("素材は要る数・持っている数・足りない数を出し、足りない・読めないときは押せない（#309）", () => {
    const needs = [{ id: "yunohana" as const, name: "湯の花", need: 75 }, { id: "yudama" as const, name: "湯玉", need: 10 }];
    expect(milestoneCostView(4000, 9000, needs, { yunohana: 20, yudama: 10 })).toMatchObject({
      canPay: false,
      materials: [
        "湯の花 75 個を使います。持っている数は 20 個です（あと 55 個足りません）。",
        "湯玉 10 個を使います。持っている数は 10 個です。",
      ],
    });
    expect(milestoneCostView(4000, 9000, needs, { yunohana: 75, yudama: 10 }).canPay).toBe(true);
    expect(milestoneCostView(4000, 3999, needs, { yunohana: 75, yudama: 10 }).canPay).toBe(false);
    const unknown = milestoneCostView(4000, 9000, needs, null);
    expect(unknown.canPay).toBe(false);
    expect(unknown.materials?.join("")).not.toMatch(/持っている数は 0/);
  });

  it("持っている素材の数は本人の行から作り、行が無ければ 0、読めなければ数を出さない（#309）", () => {
    expect(ownedMaterials([{ material_id: "yudama", quantity: 4 }])).toEqual({ yunohana: 0, yudama: 4, yunokessho: 0 });
    expect(ownedMaterials([{ material_id: "yudama", quantity: null }])).toBeNull();
    expect(ownedMaterialsText(ownedMaterials([]))).toBe("持っている素材: 湯の花 0 個・湯玉 0 個・湯の結晶 0 個");
    expect(ownedMaterialsText(null)).toBe("持っている素材: 読み込めませんでした");
  });

  it("Lv11 からは要る経験値が増え、Lv100 は最高のレベルと伝える（#309）", () => {
    expect(petGrowthView({ ...yuno, exp: 520, level: 11, milestone_cleared: 10 })).toEqual({
      ratio: 0.25,
      text: "次の Lv12 まで、あと経験値 60",
      milestone: null,
    });
    expect(petGrowthView({ ...yuno, exp: 99_999, level: 100, milestone_cleared: 95 })).toEqual({
      ratio: 1,
      text: "Lv100 は、いまの最高のレベルです。",
      milestone: null,
    });
  });

  it("ゆのすけの凸は次に進む入浴の回数を添え、ほかの子では回数を言わない", () => {
    expect([0, 1, 2, 3].map((awakening) => /累計の入浴が (\d+) 回/.exec(awakeningText({ ...yuno, awakening }))?.[1])).toEqual([
      "10", "30", "60", "100",
    ]);
    expect(awakeningText({ ...yuno, awakening: 4 })).toContain("凸 4 / 4（入浴の回数で進む凸は、すべて進みました）");
    expect(awakeningText({ ...yuno, item_id: "pet_a" })).toBe("凸 0 / 4");
  });

  it("コインを使う前に費用と残高を出し、足りない・残高が読めないときは押せない", () => {
    expect(milestoneCostView(500, 1200)).toEqual({
      text: "500 コインを使います。持っているコインは 1,200 です（使うと残り 700）。",
      canPay: true,
    });
    expect(milestoneCostView(500, 500).canPay).toBe(true);
    expect(milestoneCostView(500, 499)).toMatchObject({ canPay: false, text: expect.stringContaining("あと 1 で足ります") });
    const unknown = milestoneCostView(500, null);
    expect(unknown.canPay).toBe(false);
    expect(unknown.text).not.toMatch(/コインは 0/);
  });
});

describe("DB のエラーの文言", () => {
  const read = (file: string) => readFileSync(join(process.cwd(), "supabase/migrations", file), "utf8");
  const bodyOf = (file: string, name: string) => {
    const sql = read(file);
    const from = sql.indexOf(`create function public.${name}(`);
    return sql.slice(from, sql.indexOf("$$;", from));
  };

  it("節目・編成の関数が返すエラーを、すべて日本語にする（DB の文言と食い違わない）", () => {
    for (const [file, name, count] of [
      ["20261229110000_pet_growth_lv100.sql", "break_pet_milestone", 7],
      ["20261227120000_pet_growth.sql", "set_pet_party", 5],
    ] as const) {
      const raised = [...bodyOf(file, name).matchAll(/raise exception '([^']+)'/g)].map((m) => m[1]!);
      expect(raised).toHaveLength(count);
      for (const message of raised) expect(petErrorMessage(message), message).toMatch(/[ぁ-ん]/);
    }
  });

  it("コイン不足・素材不足・節目の前・もう超えた・無い節目を区別し、知らないエラーは分類しない", () => {
    const messages = [
      "insufficient coins",
      "insufficient materials",
      "milestone not reached",
      "milestone already cleared",
      "milestone not found",
    ].map((m) => petErrorMessage(m));
    expect(new Set(messages).size).toBe(5);
    expect(petErrorMessage(NETWORK)).toBeNull();
    expect(petErrorMessage(undefined)).toBeNull();
  });
});

describe("節目を超える操作の後の読み直し", () => {
  const ready = { ...yuno, exp: 300, level: 5 };
  const crossed = { ...ready, level: 7, milestone_cleared: 5 };

  it("成功したら、読み直した実際のレベルを伝える", async () => {
    expect(await breakMilestone(ready, 5, ok, async () => stateOf({ pets: [crossed] }))).toBe(
      "ゆのすけは Lv5 の節目を超えました。いまは Lv7 です。",
    );
  });

  it("DB では済んだのに応答が届かないときも、読み直して「超えました」と伝える（通信エラー・例外）", async () => {
    let server = ready;
    const lost = (how: () => never | { error: { message: string } }) => async () => {
      server = crossed;
      return how();
    };
    const reload = async () => stateOf({ pets: [server] });
    expect(await breakMilestone(ready, 5, lost(() => ({ error: { message: NETWORK } })), reload)).toContain("超えました");
    server = ready;
    expect(await breakMilestone(ready, 5, lost(() => { throw new Error("offline"); }), reload)).toContain("超えました");
  });

  it("再送で「もう超えている」と拒否されても、済んでいれば「超えました」と伝える", async () => {
    expect(await breakMilestone(ready, 5, fail("milestone already cleared"), async () => stateOf({ pets: [crossed] }))).toContain("超えました");
  });

  it("通信エラーで済んでいないときは、超えたとも減っていないとも言い切らず、押し直せると伝える", async () => {
    const text = await breakMilestone(ready, 5, fail(NETWORK), async () => stateOf({ pets: [ready] }));
    expect(text).not.toMatch(/超えました|減っていません/);
    expect(text).toContain("二重にコインが減ることはありません");
  });

  it("コイン不足は不足と伝える", async () => {
    expect(await breakMilestone(ready, 5, fail("insufficient coins"), async () => stateOf({ pets: [ready] }))).toContain("コインが足りない");
  });

  it("読み直しにも失敗したら、確かめられていないことを伝える", async () => {
    for (const call of [ok, fail(NETWORK), fail("insufficient coins")]) {
      expect(await breakMilestone(ready, 5, call, async () => null)).toContain("「読み直す」を押して");
    }
  });
});

describe("編成", () => {
  it("3 体まで選べ、4 体目は入らない", () => {
    let selected: string[] = [];
    for (const id of ["a", "b", "c", "d"]) selected = togglePartyMember(selected, id);
    expect(selected).toEqual(["a", "b", "c"]);
    expect(togglePartyMember(selected, "b")).toEqual(["a", "c"]);
  });

  it("0 体と、変えていない編成は保存できない", () => {
    expect(partySelectionView([], ["a"])).toMatchObject({ canSave: false, text: expect.stringContaining("1 体は選んで") });
    expect(partySelectionView(["b", "a"], ["a", "b"]).canSave).toBe(false);
    expect(partySelectionView(["a", "b"], ["a"]).canSave).toBe(true);
    expect(partySelectionView(["a", "b", "c", "d"], ["a"]).canSave).toBe(false);
  });

  it("保存の後に読み直した編成で結果を決める（応答が届かなくても、済んでいれば保存済み）", async () => {
    const after = async () => stateOf({ party: ["a", "b"], partyChosen: true });
    for (const call of [ok, fail(NETWORK)]) {
      expect(await saveParty(["a", "b"], call, after)).toEqual({ saved: true, message: "編成を保存しました。" });
    }
  });

  it("保存できなかったときは選択を残し、理由を伝える", async () => {
    const before = async () => stateOf({ party: ["a"], partyChosen: true });
    expect(await saveParty(["a", "x"], fail("pet not owned"), before)).toMatchObject({
      saved: false,
      message: expect.stringContaining("持っていないお湯わらし"),
    });
    const unknown = await saveParty(["a", "b"], fail(NETWORK), async () => null);
    expect(unknown.saved).toBe(false);
    expect(unknown.message).toContain("「読み直す」を押して");
  });
});

describe("二度押しの防止", () => {
  it("実行中の 2 回目は呼ばず、終わったら（失敗しても）また押せる", async () => {
    const exclusive = singleFlight();
    let calls = 0;
    let finish = () => {};
    const first = exclusive(() => {
      calls++;
      return new Promise<void>((resolve) => (finish = resolve));
    });
    expect(await exclusive(async () => void calls++)).toBe(false);
    finish();
    expect(await first).toBe(true);
    expect(calls).toBe(1);
    await expect(exclusive(async () => { throw new Error("x"); })).rejects.toThrow("x");
    expect(await exclusive(async () => void calls++)).toBe(true);
    expect(calls).toBe(2);
  });
});

describe("入浴でもらった経験値の文", () => {
  const names = new Map([["pet_yunosuke", "ゆのすけ"], ["a", "らっこる"]]);

  it("履歴の行の量と、入った子の名前を出す", () => {
    expect(earnedExpMessage({ amount: 100, item_ids: ["pet_yunosuke"] }, names)).toBe("ゆのすけに経験値 100 が入りました。");
    expect(earnedExpMessage({ amount: 70, item_ids: ["pet_yunosuke", "a"] }, names)).toBe("ゆのすけ・らっこるに、経験値が 70 ずつ入りました。");
  });

  it("同じ日の 2 回目など、行が無いときは入ったと言わない", () => {
    const text = earnedExpMessage(null, names);
    expect(text).not.toMatch(/入りました|もらいました/);
    expect(text).toContain("1 日 1 回分まで");
  });

  it("名前が読めなくても、入ったことは伝える", () => {
    expect(earnedExpMessage({ amount: 100, item_ids: ["pet_yunosuke"] }, new Map())).toBe("編成の子に経験値 100 が入りました。");
    expect(petName(new Map(), "x")).toBe("お湯わらし");
  });
});
