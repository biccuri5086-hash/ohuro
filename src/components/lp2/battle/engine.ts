// LP「おためしバトル」の計算部分（画面に依存しない純粋な関数）。
// 仕様: 「おふろクエスト LPおためしバトル仕様書」（所有者提供）。数値・スキル制限・タイマーは LP のおためし用の調整値で、
// 正式版の全ダンジョンに適用する仕様ではない（開発中）。乱数は使わず、同じ操作なら必ず同じ結果になる。
// サーバー・保存・計測とは無関係（コイン・ガチャ・報酬の確定は行わない。デモ内の演出だけ）。

export type Element = "water" | "hot" | "foam"; // 水 / お湯 / 泡
export type AllyId = "yuno" | "awamoko" | "mizuhane";

/** 属性の相性：水 → 泡 → お湯 → 水（左が右に有利。D-016） */
const BEATS: Record<Element, Element> = { water: "foam", foam: "hot", hot: "water" };
export const elementMultiplier = (atk: Element, def: Element): number =>
  BEATS[atk] === def ? 1.5 : BEATS[def] === atk ? 0.75 : 1;

export const ELEMENT_LABEL: Record<Element, string> = { water: "水", hot: "お湯", foam: "泡" };

/** 通信なしの固定値（仕様書 §2）。名前は表示用。ゆのすけ = 仕様書の「ゆげきつね」（所有者が改名） */
export const ALLY_SPECS = [
  { id: "yuno", name: "ゆのすけ", element: "hot", maxHp: 270, maxMp: 2, atk: 110, def: 80, spd: 120 },
  { id: "awamoko", name: "あわもこ", element: "foam", maxHp: 315, maxMp: 6, atk: 85, def: 115, spd: 95 },
  { id: "mizuhane", name: "みずはね", element: "water", maxHp: 300, maxMp: 4, atk: 90, def: 95, spd: 115 },
] as const satisfies readonly {
  id: AllyId;
  name: string;
  element: Element;
  maxHp: number;
  maxMp: number;
  atk: number;
  def: number;
  spd: number;
}[];

export const BOSS_SPEC = { name: "洞窟の番人", element: "water" as Element, maxHp: 950, atk: 160, def: 95 };

export const SKILL_COST = 2;
export const BARRIER_CAP = 125;
export const HEAL_AMOUNT = 108;
export const HEAL_THRESHOLD = 0.65; // 最大HPの65%以下の味方が対象
export const SELECT_MS = 8000; // スキル選択の猶予
export const AUTO_MS = 1650; // スキルが使えないターンの自動進行
export const ALLY_STEP_MS = 620; // 味方1回の見せ方
export const BOSS_STEP_MS = 1000; // 番人の反撃の見せ方

export const SKILLS: Record<AllyId, { name: string; maxUses: number; hint: string }> = {
  yuno: { name: "ゆけむり隠し", maxUses: 1, hint: "番人にダメージ。次に受ける単体攻撃を半分に、番人の次の攻撃を弱める" },
  awamoko: { name: "あわのまゆ", maxUses: 3, hint: "味方1体にバリア（最大125を吸収）" },
  mizuhane: { name: "しずく便り", maxUses: 2, hint: "HPが65%以下の味方1体を最大108回復" },
};

export type Ally = {
  id: AllyId;
  name: string;
  element: Element;
  maxHp: number;
  hp: number;
  maxMp: number;
  mp: number;
  atk: number;
  def: number;
  spd: number;
  barrier: number;
  usesLeft: number;
  guard: boolean; // ゆけむり隠し：次に受ける単体攻撃を50%軽減
};

export type Boss = { name: string; element: Element; maxHp: number; hp: number; atk: number; def: number; weakened: boolean };

export type Battle = {
  turn: number;
  allies: Ally[];
  boss: Boss;
  result: null | "win" | "lose";
};

export type BossPlan = { name: string; power: number; target: AllyId | "all"; big: boolean };

export type Action = { type: "normal" } | { type: "skill"; user: AllyId; target: AllyId | "boss" };

/** 画面で順に見せるための1コマ。after はその時点の状態。 */
export type Step = {
  text: string;
  after: Battle;
  ms: number;
  /** 当たり・回復・バリアの表示用 */
  fx?: { target: AllyId | "boss"; kind: "dmg" | "heal" | "barrier" | "guard"; n?: number };
};

export function newBattle(): Battle {
  return {
    turn: 1,
    allies: ALLY_SPECS.map((a) => ({
      id: a.id,
      name: a.name,
      element: a.element,
      maxHp: a.maxHp,
      hp: a.maxHp,
      maxMp: a.maxMp,
      mp: a.maxMp,
      atk: a.atk,
      def: a.def,
      spd: a.spd,
      barrier: 0,
      usesLeft: SKILLS[a.id].maxUses,
      guard: false,
    })),
    boss: { ...BOSS_SPEC, hp: BOSS_SPEC.maxHp, weakened: false },
    result: null,
  };
}

const alive = (a: Ally) => a.hp > 0;
const bySpeedDesc = (a: Ally, b: Ally) => b.spd - a.spd;

/** 番人の今ターンの攻撃（ターン開始時に予告する） */
export function bossPlan(b: Battle): BossPlan {
  const fastest = b.allies.filter(alive).sort(bySpeedDesc)[0];
  if (b.turn % 6 === 0) return { name: "大しぶき", power: 3.0, target: "all", big: true };
  if (b.turn % 3 === 0) return { name: "岩くだき", power: 1.85, target: fastest?.id ?? "yuno", big: true };
  return { name: "通常攻撃", power: 0.7, target: fastest?.id ?? "yuno", big: false };
}

/** スキルの対象になれる相手（ボタンの有効・無効と、対象選択の一覧に使う） */
export function skillTargets(b: Battle, user: AllyId): (AllyId | "boss")[] {
  const u = b.allies.find((a) => a.id === user)!;
  if (b.result || !alive(u) || u.mp < SKILL_COST || u.usesLeft <= 0) return [];
  if (user === "yuno") return b.boss.hp > 0 ? ["boss"] : [];
  if (user === "awamoko") return b.allies.filter((a) => alive(a) && a.barrier === 0).map((a) => a.id);
  return b.allies.filter((a) => alive(a) && a.hp <= a.maxHp * HEAL_THRESHOLD).map((a) => a.id);
}

export const canUseAnySkill = (b: Battle): boolean => b.allies.some((a) => skillTargets(b, a.id).length > 0);

const clone = (b: Battle): Battle => ({ ...b, allies: b.allies.map((a) => ({ ...a })), boss: { ...b.boss } });
const ally = (b: Battle, id: AllyId) => b.allies.find((a) => a.id === id)!;

/** 基本ダメージ→属性・状態補正→四捨五入（仕様書 §6）。バリアの吸収は別に行う。 */
export function rawDamage(atk: number, power: number, def: number, elem: number, weak = 1, guard = 1): number {
  return Math.round(((atk * power * 100) / (100 + def)) * elem * weak * guard);
}

function hitAlly(b: Battle, target: Ally, rounded: number): { hpLoss: number; absorbed: number } {
  const absorbed = Math.min(target.barrier, rounded);
  target.barrier -= absorbed;
  const hpLoss = Math.max(0, rounded - absorbed);
  target.hp = Math.max(0, target.hp - hpLoss);
  return { hpLoss, absorbed };
}

/** 1ターンを最後まで進め、見せる順のコマ（Step）と、ターン後の状態を返す。入力の状態は変えない。 */
export function playTurn(start: Battle, action: Action): { steps: Step[]; end: Battle } {
  const b = clone(start);
  const steps: Step[] = [];
  const push = (text: string, ms: number, fx?: Step["fx"]) => steps.push({ text, ms, fx, after: clone(b) });
  const plan = bossPlan(b);

  let skillUser: AllyId | null = null;
  if (action.type === "skill") {
    const ok = skillTargets(b, action.user).includes(action.target);
    if (ok) {
      skillUser = action.user;
      const u = ally(b, action.user);
      u.mp -= SKILL_COST;
      u.usesLeft -= 1;
      if (action.user === "yuno") {
        const d = rawDamage(u.atk, 1, b.boss.def, elementMultiplier(u.element, b.boss.element));
        b.boss.hp = Math.max(0, b.boss.hp - d);
        u.guard = true;
        b.boss.weakened = true;
        push(`${u.name}の「${SKILLS.yuno.name}」！ 番人に${d}ダメージ。番人の次の攻撃が弱まった`, ALLY_STEP_MS, { target: "boss", kind: "dmg", n: d });
      } else if (action.user === "awamoko") {
        const t = ally(b, action.target as AllyId);
        t.barrier = BARRIER_CAP;
        push(`${u.name}の「${SKILLS.awamoko.name}」！ ${t.name}にバリア`, ALLY_STEP_MS, { target: t.id, kind: "barrier", n: BARRIER_CAP });
      } else {
        const t = ally(b, action.target as AllyId);
        const heal = Math.min(HEAL_AMOUNT, t.maxHp - t.hp);
        t.hp += heal;
        push(`${u.name}の「${SKILLS.mizuhane.name}」！ ${t.name}が${heal}回復`, ALLY_STEP_MS, { target: t.id, kind: "heal", n: heal });
      }
    }
  }

  // 味方の通常攻撃（スキルを使った仲間は、そのターンは通常攻撃しない）。素早さの順。
  if (b.boss.hp > 0) {
    for (const a of [...b.allies].sort(bySpeedDesc)) {
      if (!alive(a) || a.id === skillUser) continue;
      const d = rawDamage(a.atk, 1, b.boss.def, elementMultiplier(a.element, b.boss.element));
      b.boss.hp = Math.max(0, b.boss.hp - d);
      push(`${a.name}の攻撃！ 番人に${d}ダメージ`, ALLY_STEP_MS, { target: "boss", kind: "dmg", n: d });
      if (b.boss.hp <= 0) break;
    }
  }

  if (b.boss.hp <= 0) {
    b.result = "win";
    push("洞窟の番人に勝利！", ALLY_STEP_MS);
    return { steps, end: clone(b) };
  }

  // 番人の反撃
  const weak = b.boss.weakened ? 0.75 : 1;
  const targets = plan.target === "all" ? b.allies.filter(alive) : b.allies.filter((a) => a.id === plan.target && alive(a));
  for (const t of targets) {
    const single = plan.target !== "all";
    const guard = single && t.guard ? 0.5 : 1;
    const rounded = rawDamage(b.boss.atk, plan.power, t.def, elementMultiplier(b.boss.element, t.element), weak, guard);
    if (single && t.guard) t.guard = false; // 全体攻撃には適用せず、消費もしない
    const { hpLoss, absorbed } = hitAlly(b, t, rounded);
    const tail = absorbed > 0 ? `（バリアが${absorbed}吸収）` : "";
    push(`番人の「${plan.name}」！ ${t.name}に${hpLoss}ダメージ${tail}`, plan.target === "all" ? BOSS_STEP_MS : BOSS_STEP_MS, {
      target: t.id,
      kind: "dmg",
      n: hpLoss,
    });
  }
  b.boss.weakened = false; // 弱体化は次の反撃（全体攻撃を含む）1回で消費

  if (b.allies.every((a) => !alive(a))) {
    b.result = "lose";
    push("今日の冒険はここまで", ALLY_STEP_MS);
    return { steps, end: clone(b) };
  }

  b.turn += 1;
  return { steps, end: clone(b) };
}
