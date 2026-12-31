import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BARRIER_CAP,
  bossPlan,
  canUseAnySkill,
  elementMultiplier,
  newBattle,
  playTurn,
  skillTargets,
  type Action,
  type Battle,
} from "@/components/lp2/battle/engine";

// LP「おためしバトル」の計算（仕様書 §2〜§6・§9）。画面の操作・時間の進行は E2E や実機で確認する。
function run(policy: (b: Battle) => Action): Battle {
  let b = newBattle();
  while (!b.result && b.turn < 40) b = playTurn(b, policy(b)).end;
  return b;
}
const hp = (b: Battle, id: string) => b.allies.find((a) => a.id === id)!.hp;

describe("おためしバトルの計算", () => {
  it("属性の相性：水→泡→お湯→水は1.5倍、逆は0.75倍、同じは1倍", () => {
    expect(elementMultiplier("water", "foam")).toBe(1.5);
    expect(elementMultiplier("foam", "hot")).toBe(1.5);
    expect(elementMultiplier("hot", "water")).toBe(1.5);
    expect(elementMultiplier("water", "hot")).toBe(0.75);
    expect(elementMultiplier("foam", "water")).toBe(0.75);
    expect(elementMultiplier("hot", "foam")).toBe(0.75);
    expect(elementMultiplier("water", "water")).toBe(1);
  });

  it("最初のターン：全員満タンで、通常攻撃は 85・46・33、番人の通常攻撃はゆのすけに47", () => {
    const b = newBattle();
    expect(b.allies.every((a) => a.hp === a.maxHp && a.mp === a.maxMp)).toBe(true);
    const { steps, end } = playTurn(b, { type: "normal" });
    expect(steps.map((s) => s.fx?.n)).toEqual([85, 46, 33, 47]);
    expect(end.boss.hp).toBe(950 - 164);
    expect(hp(end, "yuno")).toBe(270 - 47);
    expect(end.turn).toBe(2);
  });

  it("番人の予告：3の倍数は岩くだき（最も素早い味方）、6の倍数は大しぶき（全員）、他は通常攻撃", () => {
    const b = newBattle();
    expect(bossPlan({ ...b, turn: 1 })).toMatchObject({ name: "通常攻撃", target: "yuno", power: 0.7 });
    expect(bossPlan({ ...b, turn: 3 })).toMatchObject({ name: "岩くだき", target: "yuno", power: 1.85, big: true });
    expect(bossPlan({ ...b, turn: 6 })).toMatchObject({ name: "大しぶき", target: "all", power: 3, big: true });
  });

  it("仕様書の確認手順：2ターン通常攻撃→3ターン目に「あわのまゆ」をゆのすけへ→通常攻撃、で勝てる", () => {
    const end = run((b) => (b.turn === 3 ? { type: "skill", user: "awamoko", target: "yuno" } : { type: "normal" }));
    expect(end.result).toBe("win");
    expect(end.boss.hp).toBe(0);
    expect(end.allies.every((a) => a.hp > 0)).toBe(true); // ゆのすけを守ると、6ターン目の大しぶきの前に倒せる
    // 途中で倒れても、最後の生存者が倒せば勝ち
    const last = run((b) => (b.turn === 1 ? { type: "skill", user: "awamoko", target: "mizuhane" } : { type: "normal" }));
    expect(last.result).toBe("win");
    expect([hp(last, "yuno"), hp(last, "awamoko")]).toEqual([0, 0]);
    expect(hp(last, "mizuhane")).toBeGreaterThan(0);
  });

  it("通常攻撃だけだと、番人のHPがわずかに残って負ける", () => {
    const end = run(() => ({ type: "normal" }));
    expect(end.result).toBe("lose");
    expect(end.boss.hp).toBeGreaterThan(0);
    expect(end.boss.hp).toBeLessThan(60);
  });

  it("同じ操作なら、必ず同じ結果になる（乱数なし）", () => {
    const f = (b: Battle): Action => (b.turn === 2 ? { type: "skill", user: "yuno", target: "boss" } : { type: "normal" });
    expect(run(f)).toEqual(run(f));
  });

  it("あわのまゆ：125まで吸収し、残りはHPから引く。バリアは次のターンにも続く", () => {
    const { end } = playTurn(newBattle(), { type: "skill", user: "awamoko", target: "yuno" });
    // 番人の通常攻撃47をバリアが吸収し、HPは減らず、バリアは125→78に減って残る
    expect(hp(end, "yuno")).toBe(270);
    expect(end.allies.find((a) => a.id === "yuno")!.barrier).toBe(BARRIER_CAP - 47);
    const next = playTurn(end, { type: "normal" }).end;
    expect(next.allies.find((a) => a.id === "yuno")!.barrier).toBe(78 - 47);
    expect(hp(next, "yuno")).toBe(270);
    const third = playTurn(next, { type: "normal" }).end; // 3ターン目の岩くだき123。残り31を吸収して消える
    expect(third.allies.find((a) => a.id === "yuno")!.barrier).toBe(0);
    expect(hp(third, "yuno")).toBe(270 - (123 - 31));
  });

  it("スキルの対象：回復はHP65%以下だけ、バリアは付いていない味方だけ、MP・回数が尽きたら使えない", () => {
    const b = newBattle();
    expect(skillTargets(b, "mizuhane")).toEqual([]); // 全員満タンなので回復する相手がいない
    expect(skillTargets(b, "yuno")).toEqual(["boss"]);
    expect(skillTargets(b, "awamoko").sort()).toEqual(["awamoko", "mizuhane", "yuno"]);
    const hurt = newBattle();
    hurt.allies[0]!.hp = Math.floor(hurt.allies[0]!.maxHp * 0.65);
    expect(skillTargets(hurt, "mizuhane")).toEqual(["yuno"]);
    hurt.allies[1]!.barrier = 50;
    expect(skillTargets(hurt, "awamoko")).not.toContain("awamoko");
    const dry = newBattle();
    dry.allies[0]!.mp = 1;
    expect(skillTargets(dry, "yuno")).toEqual([]);
    const spent = newBattle();
    spent.allies[0]!.usesLeft = 0;
    expect(skillTargets(spent, "yuno")).toEqual([]);
    expect(canUseAnySkill(newBattle())).toBe(true);
  });

  it("しずく便り：最大108回復し、最大HPを超えない", () => {
    const b = newBattle();
    b.allies[0]!.hp = 100;
    const { end } = playTurn(b, { type: "skill", user: "mizuhane", target: "yuno" });
    expect(hp(end, "yuno")).toBe(100 + 108 - 47); // 回復108のあと、番人の通常攻撃47を受ける
    const near = newBattle();
    near.allies[0]!.maxHp = 200;
    near.allies[0]!.hp = 130; // 65%ちょうどは対象。回復は残りの70だけ
    const r = playTurn(near, { type: "skill", user: "mizuhane", target: "yuno" });
    expect(r.steps[0]?.fx).toMatchObject({ kind: "heal", n: 70 });
  });

  it("ゆけむり隠し：次の単体攻撃を半分に、番人の次の攻撃を25%弱め、全体攻撃では消費しない", () => {
    const b = newBattle();
    const t1 = playTurn(b, { type: "skill", user: "yuno", target: "boss" });
    // 弱体化（×0.75）と単体軽減（×0.5）が同時にかかる：通常攻撃 47 → 18
    expect(hp(t1.end, "yuno")).toBe(270 - 18);
    expect(t1.end.boss.weakened).toBe(false);
    expect(t1.end.allies[0]!.guard).toBe(false);
    // 全体攻撃（6ターン目）には軽減が適用されず、消費もされない
    const t6 = { ...newBattle(), turn: 6 };
    t6.allies[0]!.guard = true;
    const r = playTurn(t6, { type: "normal" });
    expect(r.end.allies[0]!.guard).toBe(true);
    expect(r.steps.find((s) => s.fx?.target === "yuno" && s.fx.kind === "dmg" && s.text.includes("大しぶき"))?.fx?.n).toBe(
      Math.round(((160 * 3 * 100) / 180) * 0.75),
    );
  });

  it("スキルを使った仲間は、そのターンの通常攻撃をしない", () => {
    const { steps } = playTurn(newBattle(), { type: "skill", user: "awamoko", target: "yuno" });
    expect(steps.filter((s) => s.text.startsWith("あわもこの攻撃")).length).toBe(0);
    expect(steps.filter((s) => s.text.startsWith("ゆのすけの攻撃")).length).toBe(1);
  });

  it("使えない操作（MP不足など）が来ても、通常攻撃として扱われ、MPは減らない", () => {
    const b = newBattle();
    b.allies[0]!.mp = 0;
    const { end } = playTurn(b, { type: "skill", user: "yuno", target: "boss" });
    expect(end.allies[0]!.mp).toBe(0);
    expect(end.allies[0]!.usesLeft).toBe(1);
  });
});

describe("おためしバトルの画面（ソースの安全確認）", () => {
  const ui = readFileSync("src/components/lp2/battle/Battle.tsx", "utf8");
  const eng = readFileSync("src/components/lp2/battle/engine.ts", "utf8");
  const state = readFileSync("src/components/lp2/battle/demoState.ts", "utf8");

  it("通信・保存・計測をしない（登録ボタンの cta_click だけ、既存の部品に任せる）", () => {
    for (const src of [ui, eng, state]) {
      for (const bad of ["fetch(", "XMLHttpRequest", "sendBeacon", "localStorage", "sessionStorage", "indexedDB", "track(", "/api/", "Math.random"]) {
        expect(src, bad).not.toContain(bad);
      }
    }
    expect(ui).toContain("InlineCta");
  });

  it("スキル選択の猶予 8 秒・自動進行 1.65 秒・見せ方の間隔が仕様書どおり", () => {
    expect(eng).toContain("SELECT_MS = 8000");
    expect(eng).toContain("AUTO_MS = 1650");
    expect(eng).toContain("ALLY_STEP_MS = 620");
    expect(eng).toContain("BOSS_STEP_MS = 1000");
  });

  it("仮の数値・開発中の注記、結果の文言（勝利・敗北のヒント・3つのボタン・特典）がある", () => {
    expect(ui).toContain("※おためし用の仮の数値です");
    expect(ui).toContain("洞窟の番人に勝利！");
    expect(ui).toContain("初勝利の報酬");
    expect(ui).toContain("今日の冒険はここまで");
    expect(ui).toContain("あわのまゆ");
    for (const t of ["湯宿に帰る", "もう一度おためし", "無料で事前登録する", "プレゼント予定", "登録はメールアドレスだけ", "写真はいりません"]) expect(ui).toContain(t);
  });

  it("最初の1回は、あそびかたを見せて止める（急に始まらない）。カウントは「はじめる」から", () => {
    const ui = readFileSync("src/components/lp2/battle/Battle.tsx", "utf8");
    expect(ui).toContain("あそびかた");
    expect(ui).toContain("スキルのボタンを押す");
    expect(ui).toContain("使う相手をタップ");
    expect(ui).toContain("番人のHPを0にしたら勝ち！");
    expect(ui).toContain("8秒で通常攻撃になります");
    // 最初のターンは ready（止まった状態）。カウントは begin() で始める
    expect(ui).toContain('setPhase(guided ? "select" : "ready")');
    expect(ui).toMatch(/const begin = \(\) => \{[\s\S]*setLeft\(SELECT_MS\)[\s\S]*setPhase\("select"\)/);
  });

  it("味方のカードの読み上げに、HP・MP・スキル名・のこり回数が入る（ボタンの名前が内側の文字を置き換えるため）", () => {
    const ui = readFileSync("src/components/lp2/battle/Battle.tsx", "utf8");
    const label = ui.slice(ui.indexOf("aria-label={`${a.name}"), ui.indexOf("disabled={!selecting || why"));
    for (const t of ["HP ${a.hp}/${a.maxHp}", "MP ${a.mp}/${a.maxMp}", "SKILLS[a.id].name", "のこり${live.usesLeft}回", "戦闘不能"]) expect(label).toContain(t);
  });
});
