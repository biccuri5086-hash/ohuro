"use client";

import type { ReactNode } from "react";
import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import gacha from "@/assets/props/gacha.webp";
import { CHARACTERS } from "@/components/lp/Characters";
import { BG } from "@/components/lp2/assets";
import { InlineCta } from "@/components/lp2/Cta";
import { Ph } from "@/components/lp2/Ph";
import { Portrait } from "./art";
import { isCapeUnlocked, unlockCape } from "./demoState";
import {
  ALLY_SPECS,
  AUTO_MS,
  BOSS_SPEC,
  ELEMENT_LABEL,
  SELECT_MS,
  SKILLS,
  SKILL_COST,
  bossPlan,
  canUseAnySkill,
  newBattle,
  playTurn,
  skillTargets,
  type Action,
  type AllyId,
  type Battle,
} from "./engine";
import s from "./battle.module.css";

// LP「おためしバトル」の画面。計算は engine.ts、ここは見せ方と時間の進行だけ。
// 登録は不要（写真も使わない）。通信・保存・計測はしない（登録ボタンだけ、既存の cta_click に記録する）。

type Phase = "intro" | "ready" | "select" | "target" | "playing" | "over";
type Pop = {
  key: number;
  target: AllyId | "boss";
  text: string;
  kind: "dmg" | "heal" | "barrier" | "guard";
};

const nameOf = (id: AllyId | "boss") =>
  id === "boss" ? BOSS_SPEC.name : ALLY_SPECS.find((a) => a.id === id)!.name;

/** 決着したら、結果の見出しが見える位置へ動かす（coachOnStage のときだけ） */
const showResult = (el: HTMLDivElement | null) => el?.scrollIntoView({ block: "center" });

export function BattleDemo({ introArt, coachOnStage = false }: { introArt?: ReactNode; coachOnStage?: boolean } = {}) {
  const [phase, setPhase] = useState<Phase>("intro");
  const [battle, setBattle] = useState<Battle>(newBattle); // ターン開始時の状態
  const [view, setView] = useState<Battle>(battle); // 見せている状態（1コマずつ進む）
  const [log, setLog] = useState<string[]>([]);
  const [left, setLeft] = useState(SELECT_MS); // スキル選択の残り時間
  const [skillUser, setSkillUser] = useState<AllyId | null>(null);
  const [pop, setPop] = useState<Pop | null>(null);
  const [firstWin, setFirstWin] = useState(false);
  const [guided, setGuided] = useState(false); // あそびかたを見たあとは、2回目から飛ばす

  const busy = useRef(false); // 二重タップ・期限切れとの二重発動を防ぐ
  const timers = useRef<number[]>([]);
  const popKey = useRef(0);
  const battleRef = useRef(battle);
  useEffect(() => {
    battleRef.current = battle;
  }, [battle]);

  const clearTimers = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };
  useEffect(() => clearTimers, []);

  const advance = useCallback((action: Action) => {
    if (busy.current) return;
    busy.current = true;
    setPhase("playing");
    setSkillUser(null);
    const { steps, end } = playTurn(battleRef.current, action);
    let t = 0;
    steps.forEach((st) => {
      timers.current.push(
        window.setTimeout(() => {
          setView(st.after);
          setLog((l) => [...l.slice(-1), st.text]);
          if (st.fx) {
            const fx = st.fx;
            setPop({
              key: ++popKey.current,
              target: fx.target,
              kind: fx.kind,
              text:
                fx.kind === "heal"
                  ? `+${fx.n}`
                  : fx.kind === "barrier"
                    ? "バリア"
                    : `-${fx.n}`,
            });
          }
        }, t),
      );
      t += st.ms;
    });
    timers.current.push(
      window.setTimeout(() => {
        setPop(null);
        setBattle(end);
        setView(end);
        busy.current = false;
        if (end.result) {
          if (end.result === "win") {
            setFirstWin(!isCapeUnlocked());
            unlockCape();
          }
          setPhase("over");
        } else {
          setLeft(SELECT_MS);
          setPhase("select");
        }
      }, t + 250),
    );
  }, []);

  // スキルを選ぶ時間（8秒）。対象選択を開いている間は止まる。使えるスキルが無いターンは 1.65 秒で自動で進む。
  const canSkill =
    phase === "select" || phase === "target" ? canUseAnySkill(battle) : true;
  useEffect(() => {
    if (phase !== "select") return;
    if (!canSkill) {
      const id = window.setTimeout(() => advance({ type: "normal" }), AUTO_MS);
      return () => window.clearTimeout(id);
    }
    const id = window.setInterval(() => {
      setLeft((v) => {
        const nv = v - 100;
        if (nv <= 0) {
          window.setTimeout(() => advance({ type: "normal" }), 0);
          return 0;
        }
        return nv;
      });
    }, 100);
    return () => window.clearInterval(id);
  }, [phase, canSkill, advance, battle.turn]);

  const start = () => {
    clearTimers();
    busy.current = false;
    const fresh = newBattle();
    setBattle(fresh);
    setView(fresh);
    setLog([]);
    setLeft(SELECT_MS);
    setSkillUser(null);
    setPop(null);
    // 最初の1回は、あそびかたを見せて止める（カウントは「はじめる」から）
    setPhase(guided ? "select" : "ready");
  };

  const begin = () => {
    setGuided(true);
    setLeft(SELECT_MS);
    setPhase("select");
  };

  // あそびかた。coachOnStage のときは盤面の上に重ねる（盤面の下だと、最初の画面に入りきらないため）
  const coach = (
                <div className={s.coach}>
                  <p className={s.coachTitle}>あそびかた</p>
                  <ol className={s.coachSteps}>
                    <li>光っているスキルのボタンを押す</li>
                    <li>使う相手をタップ</li>
                    <li>番人のHPを0にしたら勝ち！</li>
                  </ol>
                  <p className={s.coachHint}>
                    <span className={s.nb}>番人は水属性。</span>
                    <span className={s.nb}>お湯は水に強い！</span>
                  </p>
                  <p className={s.coachNote}>
                    <span className={s.nb}>選ばないと、</span>
                    <span className={s.nb}>8秒で通常攻撃になります。</span>
                  </p>
                  <button type="button" className={s.start} onClick={begin}>
                    はじめる
                  </button>
                </div>
  );

  const plan = bossPlan(battle);
  // 最初の1手だけ、押すカードを1枚にしぼって光らせる（ほかのカードも押せる）
  const firstMove = coachOnStage && log.length === 0;
  const targets = skillUser ? skillTargets(battle, skillUser) : [];
  const selecting = phase === "select" || phase === "target";
  const partyHp = view.allies.reduce((n, a) => n + Math.max(0, a.hp), 0);
  const partyMax = view.allies.reduce((n, a) => n + a.maxHp, 0);
  const pct = (v: number, m: number) =>
    `${Math.max(0, Math.min(100, (v / m) * 100))}%`;

  const reason = (id: AllyId): string => {
    const a = battle.allies.find((x) => x.id === id)!;
    if (a.hp <= 0) return "戦闘不能";
    if (a.usesLeft <= 0) return "使いきった";
    if (a.mp < SKILL_COST) return "MPたりない";
    if (skillTargets(battle, id).length === 0)
      return id === "mizuhane" ? "まだ元気" : "対象なし";
    return "";
  };

  return (
    <div className={`${s.wrap} ${coachOnStage ? s.steady : ""}`} id="battle-demo" data-playing={phase !== "intro" && phase !== "over"}>
      {phase === "intro" ? (
        <div className={s.intro}>
          {introArt}
          <p className={s.introTitle}>
            <span className={s.nb}>湯けむりの洞窟の</span>
            <span className={s.nb}>番人に挑もう！</span>
          </p>
          <p className={s.introSub}>登録はいりません</p>
          <button type="button" className={s.start} onClick={start}>
            バトル開始
          </button>
          <p className={s.note}>
            <Ph t="※おためし用の仮の数値です（変わる場合があります）。" />
          </p>
        </div>
      ) : (
        <>
          {/* 戦闘の画面：上に番人のHP・ターン・選ぶ時間、中央に番人、下に味方のカード（スキルが使えるカードは光る） */}
          <div className={s.stage}>
            <Image
              src={BG.dungeonA}
              alt=""
              fill
              sizes="(min-width: 600px) 560px, 100vw"
              className={s.stageBg}
              style={{ objectPosition: "50% 20%" }}
            />
            <div className={s.stageShade} />
            {coachOnStage && phase === "ready" ? <div className={s.coachLayer}>{coach}</div> : null}

            {/* 上の帯：味方みんなのHP｜ターンと残り時間｜番人のHP */}
            <section className={s.hud} aria-label="戦況">
              <div className={s.hudSide}>
                <div className={s.hudLabel}>みんなのHP</div>
                <div
                  className={`${s.bar} ${s.bigBar}`}
                  role="progressbar"
                  aria-label="味方のHPの合計"
                  aria-valuemin={0}
                  aria-valuemax={partyMax}
                  aria-valuenow={partyHp}
                >
                  <i style={{ width: pct(partyHp, partyMax) }} />
                  <span>
                    {partyHp} / {partyMax}
                  </span>
                </div>
              </div>
              <div className={s.turn}>
                <small>ターン{view.turn}</small>
                <b aria-hidden="true">
                  {phase === "select" || phase === "target"
                    ? `0:0${Math.min(8, Math.ceil((canSkill ? left : SELECT_MS) / 1000))}`
                    : "0:08"}
                </b>
              </div>
              <div className={`${s.hudSide} ${s.hudBoss}`}>
                <div className={s.hudLabel}>
                  <b>{BOSS_SPEC.name}</b>
                  <span className={s.elem}>{ELEMENT_LABEL.water}</span>
                </div>
                <div
                  className={`${s.bar} ${s.bigBar} ${s.bossBar}`}
                  role="progressbar"
                  aria-label="番人のHP"
                  aria-valuemin={0}
                  aria-valuemax={BOSS_SPEC.maxHp}
                  aria-valuenow={view.boss.hp}
                >
                  <i style={{ width: pct(view.boss.hp, BOSS_SPEC.maxHp) }} />
                  <span>
                    {view.boss.hp} / {BOSS_SPEC.maxHp}
                  </span>
                </div>
              </div>
            </section>
            {view.boss.weakened && (
              <p className={s.weakRow}>
                <span className={s.weak}>次の攻撃 −25%</span>
              </p>
            )}

            {(phase === "select" || phase === "target") && (
              <div className={s.timer} aria-hidden="true">
                <i
                  style={{ width: canSkill ? pct(left, SELECT_MS) : "100%" }}
                  className={canSkill ? "" : s.auto}
                />
              </div>
            )}

            {/* 戦場：左に味方、右に番人。向かい合う */}
            <div className={s.field} aria-label="洞窟の番人との戦い">
              <div className={s.party}>
                {view.allies.map((a, i) => {
                  const dead = a.hp <= 0;
                  const aimed =
                    phase !== "over" &&
                    !dead &&
                    (plan.target === "all" || plan.target === a.id);
                  return (
                    <div
                      key={a.id}
                      className={`${s.sprite} ${s[`pos${i}` as "pos0"]} ${dead ? s.spriteDead : ""} ${aimed ? (plan.big ? s.spriteAimedBig : s.spriteAimed) : ""}`}
                    >
                      <Portrait
                        id={a.id}
                        element={a.element}
                        label={a.name}
                        className={`${s.spriteArt} ${pop?.target === a.id ? s.hit : ""}`}
                      />
                      {pop?.target === a.id && (
                        <span
                          key={pop.key}
                          className={`${s.pop} ${pop.kind === "heal" ? s.popHeal : pop.kind === "barrier" ? s.popBarrier : ""}`}
                        >
                          {pop.text}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className={s.enemy}>
                <Portrait
                  id="boss"
                  element="water"
                  label="番"
                  className={`${s.bossArt} ${pop?.target === "boss" ? s.hit : ""}`}
                />
                {pop?.target === "boss" && (
                  <span key={pop.key} className={`${s.pop} ${s.popBoss}`}>
                    {pop.text}
                  </span>
                )}
              </div>
            </div>

            {phase !== "over" && (
              <p
                className={`${s.next} ${plan.big ? s.big : ""}`}
                aria-live="polite"
              >
                <span>次の攻撃</span>
                <b>
                  {plan.name} →{" "}
                  {plan.target === "all" ? "みんな" : nameOf(plan.target)}
                </b>
              </p>
            )}

            <ul className={s.log} aria-live="polite" aria-label="戦闘のようす">
              {log.length === 0 ? (
                <li>{coachOnStage ? "まずは、光っている「あわもこ」を押そう。" : "作戦を立てよう。"}</li>
              ) : (
                log.map((t, i) => <li key={`${i}-${t}`}>{t}</li>)
              )}
            </ul>

            {/* 味方のカード（スキルが使えるときは、カードを押してスキルを選ぶ） */}
            <ul className={s.allies}>
              {view.allies.map((a) => {
                const dead = a.hp <= 0;
                const aimed =
                  phase !== "over" &&
                  !dead &&
                  (plan.target === "all" || plan.target === a.id);
                const pickable = phase === "target" && targets.includes(a.id);
                const why = reason(a.id);
                const live = battle.allies.find((x) => x.id === a.id)!;
                const ready = selecting && why === "" && (!firstMove || a.id === "awamoko");
                return (
                  <li
                    key={a.id}
                    className={`${s.ally} ${dead ? s.dead : ""} ${aimed && plan.big ? s.aimedBig : aimed ? s.aimed : ""} ${pickable ? s.pickable : ""} ${ready ? s.ready : ""}`}
                  >
                    <button
                      type="button"
                      className={s.allyBtn}
                      aria-label={`${a.name}　HP ${a.hp}/${a.maxHp}　MP ${a.mp}/${a.maxMp}${a.barrier > 0 ? `　バリア ${a.barrier}` : ""}${a.hp <= 0 ? "　戦闘不能" : ""}　${SKILLS[a.id].name}（消費MP${SKILL_COST}・のこり${live.usesLeft}回）${why ? `：${why}` : ""}`}
                      disabled={!selecting || why !== ""}
                      onClick={() => {
                        setSkillUser(a.id);
                        setPhase("target");
                      }}
                    >
                      <Portrait
                        id={a.id}
                        element={a.element}
                        label={a.name}
                        className={`${s.allyArt} ${pop?.target === a.id ? s.hit : ""}`}
                      />
                      <span className={s.nameRow}>
                        <b>{a.name}</b>
                        <span className={s.elem}>
                          {ELEMENT_LABEL[a.element]}
                        </span>
                      </span>
                      <span
                        className={s.bar}
                        role="progressbar"
                        aria-label={`${a.name}のHP`}
                        aria-valuemin={0}
                        aria-valuemax={a.maxHp}
                        aria-valuenow={a.hp}
                      >
                        <i style={{ width: pct(a.hp, a.maxHp) }} />
                      </span>
                      <span className={s.num}>
                        {a.hp}/{a.maxHp}
                      </span>
                      <span className={s.mpBar} aria-hidden="true">
                        <i style={{ width: pct(a.mp, a.maxMp) }} />
                      </span>
                      <span
                        className={s.mp}
                        aria-label={`MP ${a.mp} / ${a.maxMp}`}
                      >
                        MP {a.mp}/{a.maxMp}
                      </span>
                      <span className={s.skillChip}>
                        <b>{SKILLS[a.id].name}</b>
                        {why && selecting ? (
                          <small>{why}</small>
                        ) : (
                          <em>のこり{live.usesLeft}回</em>
                        )}
                      </span>
                    </button>
                    {a.barrier > 0 && (
                      <div className={s.barrier}>バリア {a.barrier}</div>
                    )}
                    {a.guard && <div className={s.barrier}>軽減中</div>}
                    {dead && <div className={s.deadTag}>戦闘不能</div>}
                  </li>
                );
              })}
            </ul>
          </div>

          {/* 操作 */}
          {phase !== "over" && (
            <div className={s.controls}>
              {phase === "ready" ? (
                coachOnStage ? null : coach
              ) : phase === "target" && skillUser ? (
                <div className={s.targetSheet}>
                  <p>
                    <b>{SKILLS[skillUser].name}</b>
                    <span>だれに使う？</span>
                  </p>
                  <div className={s.targetBtns}>
                    {targets.map((t) => (
                      <button
                        key={t}
                        type="button"
                        className={s.target}
                        onClick={() =>
                          advance({ type: "skill", user: skillUser, target: t })
                        }
                      >
                        {nameOf(t)}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className={s.close}
                    onClick={() => setPhase("select")}
                  >
                    閉じる
                  </button>
                </div>
              ) : (
                <>
                  {coachOnStage && canSkill && selecting && (
                    <p className={s.autoText}>光っているカードを、1枚えらぼう。</p>
                  )}
                  {!canSkill && selecting && (
                    <p className={s.autoText}>
                      使えるスキルがないので、自動で進みます
                    </p>
                  )}
                  <button
                    type="button"
                    className={`${s.normal} ${coachOnStage ? s.normalQuiet : ""}`}
                    disabled={!selecting}
                    onClick={() => advance({ type: "normal" })}
                  >
                    通常攻撃で進める ▶▶
                  </button>
                </>
              )}
            </div>
          )}

          {/* 結果 */}
          {phase === "over" && (
            <div
              className={`${s.result} ${battle.result === "win" ? s.win : s.lose}`}
              role="status"
              ref={coachOnStage ? showResult : undefined}
            >
              {battle.result === "win" ? (
                <>
                  <p className={s.resultTitle}>洞窟の番人に勝利！</p>
                  <p className={s.reward}>
                    {firstWin ? (
                      <>
                        初勝利の報酬
                        <br />
                        <b>『湯上がりケープ』</b>
                        <span>湯宿で着用イメージが見られます</span>
                      </>
                    ) : (
                      <span>湯上がりケープは解放ずみです</span>
                    )}
                  </p>
                </>
              ) : (
                <>
                  <p className={s.resultTitle}>今日の冒険はここまで</p>
                  <p className={s.reward}>
                    <span>
                      <Ph t="ヒント：3ターン目の大技に合わせて「あわのまゆ」を使ってみよう" />
                    </span>
                  </p>
                </>
              )}
              <div className={s.resultBtns}>
                <a href="#yado" data-play-tab="yado" className={s.ghost}>
                  湯宿に帰る
                </a>
                <button type="button" className={s.ghost} onClick={start}>
                  もう一度おためし
                </button>
              </div>
              <InlineCta className={s.regist}>無料で事前登録する</InlineCta>
              <div className={s.give}>
                <Image src={gacha} alt="" sizes="44px" className={s.giveImg} />
                <Image
                  src={CHARACTERS.asahigitsune.src}
                  alt=""
                  sizes="44px"
                  className={s.giveImg}
                />
                <p>
                  <b>無料10連ガチャ ＋ あさひぎつね</b>（プレゼント予定）
                  <br />
                  <Ph t="登録はメールアドレスだけ。写真はいりません。確認メールのリンクを開くと登録完了です。" />
                </p>
              </div>
            </div>
          )}
          <p className={s.note}>
            <Ph t="※おためし用の仮の数値です（変わる場合があります）。" />
          </p>
        </>
      )}
    </div>
  );
}
