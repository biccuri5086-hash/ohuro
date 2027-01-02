import Image from "next/image";
import type { Metadata } from "next";
import "@fontsource/mochiy-pop-one/japanese-400.css";
import "@fontsource/mochiy-pop-one/latin-400.css";
import "@fontsource/zen-maru-gothic/japanese-500.css";
import "@fontsource/zen-maru-gothic/japanese-700.css";
import "@fontsource/zen-maru-gothic/latin-500.css";
import "@fontsource/zen-maru-gothic/latin-700.css";
import gacha from "@/assets/props/gacha.webp";
import { CharacterImage } from "@/components/lp/Characters";
import { FurnitureImage } from "@/components/lp/Furniture";
import { RoomPlayground } from "@/components/lp2/RoomPlayground";
import { BattleDemo } from "@/components/lp2/battle/Battle";
import { HeroCta, PageViewTracker, ScrollTracker, StickyCta, TrackedSignupForm } from "@/components/lp/Tracking";
import { InlineCta } from "@/components/lp2/Cta";
import { TRIAL_LINKS } from "@/components/lp2/config";
import { BG, CHAR, PROP, LOGO_WORDMARK } from "@/components/lp2/assets";
import { Ph } from "@/components/lp2/Ph";
import { BONUS_FREE_ITEM_NOTE } from "@/lib/lp/bonus-copy";
import { Portrait } from "@/components/lp2/battle/art";
import { LP_LATER_NOTE, LP_SHOW_BATTLE } from "@/lib/lp-flags";
import { REWARD_LP_LINE } from "@/lib/waitlist/reward";
import s from "./yado.module.css";

export const metadata: Metadata = {
  title: "おふろクエスト（開発中）| おふろ、めんどい…を、冒険にするアプリ。",
  description:
    "お風呂に入るきっかけを、ゆるい冒険にするアプリ（開発中）。湯宿をコーディネートして、お湯わらしと暮らそう。事前登録の特典は、無料10連ガチャと限定お湯わらし「あさひぎつね」をプレゼント予定です。",
};

const REASSURE = [
  { head: "パシャリボーナスは？", text: "コインは25％アップ（1.25倍）で考えています（仮）。場所は自由。お金で撮影を飛ばせません。" },
  { head: "撮らなくても？", text: "遊べます。自己申告でも、冒険は同じように進みます。" },
  { head: "どこかに送られる？", text: "写真は集めません。サーバーにも、外部のAIにも送りません。端末の外に出しません。人や身体は撮りません。撮影は入浴の証明ではありません。" },
] as const;

const FAQ = [
  { q: "無料ですか？", a: "基本無料で遊べる予定です。有料の予定があるのは、月間パスと限定衣装です（どちらも任意・検討中）。月間パス（月額590円の予定）では、コイン・育成アイテム・限定アイテム・パス専用キャラクターの配布を検討中です。ガチャに出ない限定衣装（1着500円、3点セット1,000円の予定）も検討中です。家具は、すべてコインで買える予定です。ガチャの排出確率は、アプリの中で見られる予定です。" },
  { q: "通知は来ますか？", a: "メールでお知らせします。先行公開（検討中）の約1週間前と、リリース日が決まったときの予定です。止めたいときは、メールの配信停止リンクから、いつでも止められます。" },
  {
    q: "コインは何に使う？",
    // バトルにふれる文は、凍結 D-323-2 のあいだ（LP_SHOW_BATTLE が false）は抜く
    a: LP_SHOW_BATTLE
      ? "ガチャ、家具の購入、お湯わらしの成長に使う予定です。おふろやバトルで、無料でためられる予定です。ガチャで出るのは、お湯わらしと衣装です。"
      : "ガチャ、家具の購入、お湯わらしの成長に使う予定です。おふろで、無料でためられる予定です。ガチャで出るのは、お湯わらしと衣装です。",
  },
  { q: "いつ公開？ 対応機種は？", a: "2027年春ごろの公開を予定しています。iPhone・Android 向けです。決まったらメールでお知らせします。" },
  { q: "登録は解除できますか？", a: "はい。メールのリンクから、いつでも配信停止・削除ができます。" },
] as const;

export default function YadoLp() {
  // 運営者と連絡先は、プライバシーポリシー・確認メールと同じ環境変数から表示する（未設定の間は出さない）
  const operator = process.env.OPERATOR_NAME?.trim() || null;
  const contact = process.env.OPERATOR_CONTACT?.trim() || null;
  // おためしバトルの入口は、凍結 D-323-2 のあいだ（LP_SHOW_BATTLE が false）は出さない
  const battleTrial = LP_SHOW_BATTLE ? TRIAL_LINKS.battle : null;
  const hasTrial = TRIAL_LINKS.yado !== null || battleTrial !== null;

  return (
    <main className={s.page}>
      <PageViewTracker />
      <ScrollTracker />

      {/* 1. 玄関：夜の湯宿の入口 */}
      <header className={s.hero}>
        <div className={s.inner}>
          <div className={s.topbar}>
            <Image src={LOGO_WORDMARK} alt="おふろクエスト" width={150} height={121} priority className={s.wordmark} />
            <span className={s.devText}>
              <span className={s.nb}>開発中の</span>
              <span className={s.nb}>アプリです</span>
            </span>
          </div>

          <h1 className={s.heroTitle}>
            <span className={s.nb}>おふろ、めんどい…を、</span>
            <span className={s.nb}>冒険にするアプリ。</span>
          </h1>

          <div
            className={s.gate}
            role="img"
            aria-label="夜の湯宿の入口。のれんと提灯の前の石段で、ゆのすけが待っているイメージ（開発中のコンセプト）"
          >
            <Image src={BG.gateNight} alt="" fill priority sizes="(min-width: 600px) 560px, 100vw" className={s.fill} style={{ objectPosition: "50% 36%" }} />
            <Image src={CHAR.yuno} alt="ゆのすけ（お湯わらしのイメージ・開発中のコンセプト）" className={s.gateFox} priority sizes="220px" />
          </div>

          <p className={s.heroLead}>
            <Ph t="おふろでコインをためて、湯宿を育てる冒険RPG" />
            <br />
            <Ph t="2027年春ごろ公開予定。基本無料の予定です。" />
          </p>

          {hasTrial && (
            <div className={s.trialRow}>
              {TRIAL_LINKS.yado && (
                <a href={TRIAL_LINKS.yado} className={s.trialBtn}>
                  湯宿を試す
                </a>
              )}
              {battleTrial && (
                <a href={battleTrial} className={s.trialBtn}>
                  おためしバトル
                </a>
              )}
            </div>
          )}

          <div className={s.heroCta}>
            <HeroCta>無料で事前登録する</HeroCta>
            <div className={s.tryRow}>
              {LP_SHOW_BATTLE ? (
                <a href="#battle" className={s.tryBtn}>
                  おためしバトル
                </a>
              ) : null}
              <a href="#yado" className={s.tryBtn}>
                湯宿を試す
              </a>
            </div>
            <a href="#bonus" className={s.heroBonus}>
              <Image src={gacha} alt="" className={s.heroBonusImg} priority sizes="40px" />
              <CharacterImage id="asahigitsune" className={s.heroBonusImg} priority sizes="40px" />
              <span>
                事前登録でプレゼント予定
                <br />
                <b>無料10連ガチャ ＋ あさひぎつね</b>
              </span>
            </a>
          </div>
        </div>
      </header>

      {/* 2.5 お湯わらしの世界観（種族・属性・相性） */}
      <section className={s.world} aria-labelledby="world-title">
        <div className={s.inner}>
          <h2 id="world-title" className={s.title}>
            <span className={s.nb}>お湯わらしって？</span>
          </h2>
          <ul className={s.storyRows}>
            <li className={s.storyRow}>
              <Image src={CHAR.yuno} alt="" className={s.storyThumb} sizes="56px" />
              <p>
                <span className={s.nb}>湯けむりから生まれた、</span>
                <span className={s.nb}>湯宿の小さな住人たち。</span>
              </p>
            </li>
            {/* かげの精の存在と設定は、凍結 D-323-2 のあいだも見せる（相談役の発言 2026-12-29。隠すのは戦い・洞窟の遊びの約束だけ） */}
            <li className={`${s.storyRow} ${s.storyBad}`}>
              <Image src={PROP.enemyB} alt="" className={s.storyThumb} sizes="56px" />
              <p>
                <span className={s.nb}>近ごろ、水を汚す</span>
                <span className={s.nb}>「かげの精」が暴れ、</span>
                <span className={s.nb}>町はお風呂どころではない…！</span>
              </p>
            </li>
            <li className={s.storyRow}>
              <FurnitureImage id="andon" decorative className={s.storyThumb} sizes="56px" />
              <p>
                <span className={s.nb}>ゆのすけたちと町を直し、</span>
                {/* 「倒す」はバトルの約束になるため、凍結 D-323-2 のあいだは町を直す話だけにする */}
                <span className={s.nb}>{LP_SHOW_BATTLE ? "元凶を倒そう。" : "にぎやかな町を取り戻そう。"}</span>
                {/* 元凶（かげの精の大元）は、いずれ倒しに行く相手として見せる（物語の一文。戦いの機能を「追加予定」とは約束しない。D-327-1 の 6） */}
                {LP_SHOW_BATTLE ? null : <span className={s.nb}>元凶のもとへは、いつか。</span>}
              </p>
            </li>
          </ul>
          <div
            className={s.tri}
            role="img"
            aria-label={LP_SHOW_BATTLE ? "属性は三すくみ。水は泡に強く、泡はお湯に強く、お湯は水に強い。" : "お湯わらしの、みずはね（水）・ゆのすけ（お湯）・あわもこ（泡）"}
          >
            {/* 相性の矢印はバトルの決まりなので、凍結 D-323-2 のあいだは出さない（3体と属性の名前は残す） */}
            {LP_SHOW_BATTLE ? (
            <svg className={s.triArrows} viewBox="0 0 320 270" aria-hidden="true">
              <defs>
                <marker id="w-arrow" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
                  <path d="M0,0 L10,5 L0,10 z" fill="#b9741a" />
                </marker>
              </defs>
              <g stroke="#b9741a" strokeWidth="4" strokeLinecap="round" fill="none" markerEnd="url(#w-arrow)">
                <line x1="236" y1="152" x2="183" y2="76" />
                <line x1="108" y1="190" x2="214" y2="190" />
                <line x1="137" y1="76" x2="84" y2="152" />
              </g>
              <g fontSize="15" fontWeight="700" fill="#b9741a" textAnchor="middle">
                <text x="238" y="106">強い</text>
                <text x="161" y="178">強い</text>
                <text x="84" y="106">強い</text>
              </g>
            </svg>
            ) : null}
            <span className={`${s.triNode} ${s.triWater}`}>
              <Portrait id="mizuhane" element="water" label="み" className={s.triImg} />
              <em className={s.elemWater}>水</em>
            </span>
            <span className={`${s.triNode} ${s.triHot}`}>
              <Portrait id="yuno" element="hot" label="ゆ" className={s.triImg} />
              <em className={s.elemHot}>お湯</em>
            </span>
            <span className={`${s.triNode} ${s.triFoam}`}>
              <Portrait id="awamoko" element="foam" label="あ" className={s.triImg} />
              <em className={s.elemFoam}>泡</em>
            </span>
            <b className={`${s.triName} ${s.triNameWater}`}>みずはね</b>
            <b className={`${s.triName} ${s.triNameHot}`}>ゆのすけ</b>
            <b className={`${s.triName} ${s.triNameFoam}`}>あわもこ</b>
          </div>
        </div>
      </section>

      {/* 2. 夜の会話：ゆのすけとの掛け合い */}
      <section className={s.talk} aria-labelledby="talk-title">
        <Image src={BG.nightSky} alt="" fill sizes="100vw" className={s.fill} style={{ objectPosition: "50% 100%" }} />
        <div className={s.inner}>
          <h2 id="talk-title" className={s.srOnly}>
            めんどくさい夜の会話
          </h2>
          <div className={s.talkRow}>
            <Image src={CHAR.yuno} alt="ゆのすけ" className={s.talkFace} sizes="64px" />
            <p className={`${s.bubble} ${s.bubbleFox}`}>そろそろ、おふろの時間かも？</p>
          </div>
          <div className={`${s.talkRow} ${s.talkYou}`}>
            <p className={`${s.bubble} ${s.bubbleYou}`}>あと1本だけ…</p>
          </div>
          <div className={s.talkRow}>
            <Image src={CHAR.yuno} alt="ゆのすけ" className={s.talkFace} sizes="64px" />
            <p className={`${s.bubble} ${s.bubbleFox}`}>いっしょに冒険に行こう！</p>
          </div>
        </div>
      </section>

      {/* 3. 4拍：めんどい → パシャッ → カギ → にぎやか（凍結 D-323-2 のあいだは、カギ・ダンジョンの場面を出さず、めんどい → おふろ → にぎやか） */}
      <section className={s.beats} aria-labelledby="beats-title">
        <h2 id="beats-title" className={s.srOnly}>
          {LP_SHOW_BATTLE ? "めんどくさい夜が、5拍で変わる" : "めんどくさい夜が、おふろで変わる"}
        </h2>

        <div className={`${s.beat} ${s.beat1}`}>
          <Image src={BG.nightSky} alt="" fill sizes="100vw" className={s.fill} style={{ objectPosition: "50% 92%" }} />
          <div className={s.inner}>
            <p className={s.beatWord}>めんどくさい夜。</p>
            <p className={s.beatNote}>スマホを見るうち、夜が更けていく。</p>
            <div className={s.beatArt} aria-hidden="true">
              <Image src={PROP.phone} alt="" className={s.b1Phone} sizes="90px" />
              <span className={s.b1Zzz}>…あと5分</span>
            </div>
          </div>
        </div>

        <div className={`${s.beat} ${s.beat2}`}>
          <Image src={BG.dressing} alt="" fill sizes="100vw" className={s.fill} style={{ objectPosition: "50% 62%" }} />
          <div className={s.inner}>
            <p className={s.beatWord}>おふろへ！</p>
            {/* 洞窟のカギは、凍結 D-323-2 のあいだは出さず、コインの話にする */}
            <p className={s.beatNote}>{LP_SHOW_BATTLE ? "入ったら、冒険のカギがもらえる。" : "入ったら、コインがもらえる。"}</p>
            <div className={s.beatArt} aria-hidden="true">
              <Image src={PROP.towel} alt="" className={s.b2Towel} sizes="120px" />
            </div>
          </div>
        </div>

        {/* カギ・ダンジョンの場面は、凍結 D-323-2 のあいだは出さない（洞窟も隠す。相談役の発言 2026-12-29） */}
        {LP_SHOW_BATTLE ? (
        <div className={`${s.beat} ${s.beat3}`}>
          <Image src={BG.dungeonB} alt="" fill sizes="100vw" className={s.fill} style={{ objectPosition: "50% 6%" }} />
          <div className={s.inner}>
            <p className={s.beatWord}>冒険スタート！</p>
            <p className={s.beatNote}>カギで、ダンジョンの扉が開く。</p>
            {/* 冒険の説明への注記（D-323-7 の 1）。町の場面（湯宿がにぎやか）には付けない */}
            <p className={s.laterNote} data-later-note="">
              {LP_LATER_NOTE}
            </p>
            <div className={s.beatArt} aria-hidden="true">
              <Image src={PROP.key} alt="" className={s.b3Key} sizes="180px" />
            </div>
          </div>
        </div>
        ) : null}

        {/* バトルの場面は、凍結 D-323-2 のあいだは出さない */}
        {LP_SHOW_BATTLE ? (
        <div className={`${s.beat} ${s.beat4}`}>
          <Image src={BG.dungeonA} alt="" fill sizes="100vw" className={s.fill} style={{ objectPosition: "50% 14%" }} />
          <div className={s.inner}>
            <p className={s.beatWord}>バトル！</p>
            <p className={s.beatNote}>
              <span className={s.nb}>湯宿を汚した</span>
              <span className={s.nb}>「かげの精」が、</span>
              <span className={s.nb}>立ちはだかる！</span>
            </p>
            <div className={s.beatArt} aria-hidden="true">
              <CharacterImage id="rakkoru" className={s.b4Hero1} sizes="110px" />
              <CharacterImage id="ryuusei" className={s.b4Hero2} sizes="110px" />
              <Image src={PROP.enemyA} alt="" className={s.b4Enemy} sizes="190px" />
              <Image src={PROP.enemyB} alt="" className={s.b4EnemyS} sizes="100px" />
              <Image src={PROP.fxHit} alt="" className={s.b4Fx} sizes="150px" />
            </div>
          </div>
        </div>
        ) : null}

        <div className={`${s.beat} ${s.beat5}`}>
          <Image src={BG.gateNight} alt="" fill sizes="100vw" className={s.fill} style={{ objectPosition: "50% 96%" }} />
          <div className={s.inner}>
            <p className={s.beatWord}>湯宿がにぎやか！</p>
            <p className={s.beatNote}>{LP_SHOW_BATTLE ? "冒険でためたコインで、汚れた湯宿を賑やかな町へ。" : "おふろでためたコインで、汚れた湯宿を賑やかな町へ。"}</p>
            <div className={s.beatArt} aria-hidden="true">
              <FurnitureImage id="chabudai" decorative sizes="170px" className={s.b5Table} />
              <FurnitureImage id="andon" decorative sizes="80px" className={s.b5Lamp} />
              <CharacterImage id="yuzunyan" className={s.b5Pet} sizes="110px" />
            </div>
          </div>
        </div>
      </section>

      {/* 4. タオル＝ダンジョンのカギ・安心の説明 */}
      <section className={s.key} id="key" aria-labelledby="key-title">
        <div className={s.inner}>
          <p className={s.bonusName}>パシャリボーナス</p>
          <h2 id="key-title" className={s.keyTitle}>
            <span className={s.nb}>おふろの前に、</span>
            <span className={s.nb}>タオルをパシャリ。</span>
          </h2>
          <p className={s.keyLead}>
            <Ph t="お風呂に入る前に、タオルの写真を1枚。撮れたなら、もう一歩目は踏み出せている。その一歩を応援したくて、「パシャリボーナス」を出します。" />
          </p>
          <p className={s.keyChips}>
            <span>撮らなくてもOK</span>
            <span>写真は端末の外に出しません</span>
          </p>

          <dl className={s.reassure} aria-label="タオル撮影の説明">
            {REASSURE.map((r) => (
              <div key={r.head} className={s.reassureRow}>
                <dt>{r.head}</dt>
                <dd>
                  <Ph t={r.text} />
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {/* 3.5 おためしバトル（登録は不要。タオルのパシャリの説明のあとに置く。仕様は所有者の「LPおためしバトル仕様書」）。凍結 D-323-2 のあいだは出さない */}
      {LP_SHOW_BATTLE ? (
      <section className={s.battle} id="battle" aria-labelledby="battle-title">
        <Image src={BG.dungeonA} alt="" fill sizes="100vw" className={s.fill} style={{ objectPosition: "50% 30%" }} />
        <div className={s.battleVeil} />
        <div className={s.inner}>
          <h2 id="battle-title" className={`${s.title} ${s.titleLight}`}>
            <span className={s.nb}>おためしバトル</span>
          </h2>
        </div>
        <BattleDemo />
      </section>
      ) : null}

      {/* 5. 湯宿の広がり ＋ すぐ下に登録CTA */}
      <section className={s.yado} id="yado" aria-labelledby="yado-title">
        <div className={s.inner}>
          <h2 id="yado-title" className={s.title}>
            <span className={s.nb}>集めて、飾って、</span>
            <span className={s.nb}>湯宿をじぶん色に。</span>
          </h2>
        </div>

        <RoomPlayground />

        <div className={s.inner}>
          <div className={s.midCta}>
            <InlineCta className="button-primary button-block">遊んだら、無料で事前登録する</InlineCta>
          </div>

          <p className={s.flowLead}>おふろ → 冒険 → コイン → つかう</p>

          <ol className={s.cuts}>
            <li>
              <span className={s.cutNum} aria-hidden="true">
                1
              </span>
              <div>
                {/* コインの出どころは、凍結 D-323-2 のあいだはおふろ（相談役の発言 2026-12-29「おふろでコインを集めるに直して」。冒険の文はコードに残す） */}
                <h3>{LP_SHOW_BATTLE ? "おふろの後、冒険でコインを集める" : "おふろでコインを集める"}</h3>
                {/* 冒険でコインを集める説明への注記（D-323-7 の 1）。家具・飾る（町と湯宿）には付けない。
                    凍結 D-323-2 のあいだは出さない（順次追加とは約束しない。相談役の発言 2026-12-29。D-327-1 の 6） */}
                {LP_SHOW_BATTLE ? (
                  <p className={s.laterNote} data-later-note="">
                    {LP_LATER_NOTE}
                  </p>
                ) : null}
              </div>
              <span className={s.cutThumbs} aria-hidden="true">
                <CharacterImage id="rakkoru" className={s.cutThumb} sizes="52px" />
                <CharacterImage id="ryuusei" className={s.cutThumb} sizes="52px" />
              </span>
            </li>
            <li>
              <span className={s.cutNum} aria-hidden="true">
                2
              </span>
              <div>
                <h3>ガチャで仲間と衣装を</h3>
              </div>
              <span className={s.cutThumbs} aria-hidden="true">
                <Image src={gacha} alt="" className={s.cutThumb} sizes="52px" />
                <CharacterImage id="yuzunyan" className={s.cutThumb} sizes="52px" />
              </span>
            </li>
            <li>
              <span className={s.cutNum} aria-hidden="true">
                3
              </span>
              <div>
                <h3>お店で家具を買って、飾る</h3>
              </div>
              <span className={s.cutThumbs} aria-hidden="true">
                <FurnitureImage id="hanakazari" decorative className={s.cutThumb} sizes="52px" />
                <FurnitureImage id="tansu" decorative className={s.cutThumb} sizes="52px" />
              </span>
            </li>
            <li>
              <span className={s.cutNum} aria-hidden="true">
                4
              </span>
              <div>
                <h3>お湯わらしを育てる</h3>
              </div>
              <span className={s.cutThumbs} aria-hidden="true">
                <Image src={CHAR.yuno} alt="" className={s.cutThumb} sizes="52px" />
              </span>
            </li>
          </ol>

          <p className={s.calm}>
            <Ph t="基本無料でコツコツ集められる予定です。" />
          </p>
          <p className={s.note}>
            <Ph t="※開発中の企画・イメージです。内容は変わる場合があります。" />
          </p>

          <div className={s.midCta}>
            <InlineCta className="button-primary button-block">無料で事前登録する</InlineCta>
          </div>
        </div>
      </section>

      {/* 6. 特典 ＋ 登録フォーム */}
      <section className={s.signup} id="bonus" aria-labelledby="signup-title">
        <Image src={BG.nightSky} alt="" fill sizes="100vw" className={s.fill} style={{ objectPosition: "50% 70%" }} />
        <div className={s.inner}>
          <h2 id="signup-title" className={`${s.title} ${s.titleLight}`}>
            <span className={s.nb}>事前登録で、</span>
            <span className={s.nb}>プレゼント予定！</span>
          </h2>

          <div className={s.rewards}>
            <figure className={s.reward}>
              <Image src={gacha} alt="無料10連ガチャの機械（開発中のコンセプト）" className={s.rewardImg} sizes="130px" />
              <figcaption>無料10連ガチャ</figcaption>
            </figure>
            <span className={s.rewardPlus} aria-hidden="true">
              ＋
            </span>
            <figure className={`${s.reward} ${s.rewardLimited}`}>
              <CharacterImage id="asahigitsune" className={s.rewardImg} sizes="130px" />
              <figcaption>
                <small>限定お湯わらし</small>
                あさひぎつね
              </figcaption>
            </figure>
          </div>
          <p className={s.asahiProfile}>
            <span className={s.nb}>あさひぎつねは、ゆのすけの親友。</span>
            <span className={s.nb}>朝いちばんの湯けむりから生まれた、</span>
            <span className={s.nb}>ぽかぽかのんびり屋。</span>
            <b>お湯属性</b>
          </p>
          <p className={s.freeNote}>
            <Ph t={BONUS_FREE_ITEM_NOTE} />
          </p>
          <p className={s.milestoneLead}>
            <Ph t="登録が増えると、おまけが増える予定です" />
          </p>
          <ul className={s.milestones}>
            <li>
              <b>50人</b>
              <span>10連ガチャをもう1回</span>
            </li>
            <li>
              <b>100人</b>
              <span>15,000コイン</span>
            </li>
            <li>
              <b>150人</b>
              <span>限定の家具</span>
            </li>
          </ul>
          <div id="signup" className={s.formBox}>
            <p className={s.formLead}>
              <strong>届いた確認リンクを開くと、登録完了です。</strong>
            </p>
            <p className={s.formMail}>
              <span className={s.nb}>件名：</span>
              <span className={s.nb}>【おふろクエスト】事前登録の確認をお願いします</span>
            </p>
            <ul className={s.trust}>
              <li>
                <Ph t="登録は、メールアドレスだけ。写真は集めません。" />
              </li>
              <li>
                <Ph t="お知らせは、先行公開の約1週間前と、リリース日が決まったときの予定。解除は、メールのリンクからいつでも。" />
              </li>
              <li>
                <Ph t="メールアドレスは、お知らせなどのために使い、同意なく第三者に提供しません。" />
              </li>
              <li>
                <Ph t="基本無料の予定。月額パス（590円の予定）と、限定衣装（500円〜の予定）は検討中。" />
              </li>
            </ul>
            <p className="signup-condition">{REWARD_LP_LINE}</p>
            <TrackedSignupForm />
          </div>
          <details className={s.moreNote}>
            <summary>人数の数え方・受け取り方</summary>
            <p className={s.noteLight}>
              <Ph t="人数は、メールの確認まで終えた人の数です。おまけは、事前登録したみんなに届く予定です。特典もおまけも、登録したメールアドレスで受け取る予定です（メールの配信停止・登録データの削除をした方は受け取れません）。" />
            </p>
          </details>
        </div>
      </section>

      {/* 7. FAQ */}
      <section className={s.faqSection} id="faq" aria-labelledby="faq-title">
        <div className={s.inner}>
          <h2 id="faq-title" className={s.title}>
            よくある質問
          </h2>
          <div className={s.faq}>
            {FAQ.map((item, i) => (
              <details key={item.q} className={s.faqItem} open={i < 2}>
                <summary className={s.faqQ}>{item.q}</summary>
                <p className={s.faqA}>
                  <Ph t={item.a} />
                </p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <footer className={s.footer}>
        <div className={s.inner}>
          <Image src={LOGO_WORDMARK} alt="おふろクエスト" width={120} height={97} className={s.footLogo} />
          <p>
            <Ph t="2027年春ごろ公開予定の、開発中のアプリです。内容・価格・時期は、変わる場合があります。" />
          </p>
          {operator && contact ? (
            <p>
              運営：{operator}
              <br />
              お問い合わせ：{contact}
            </p>
          ) : null}
          <p>
            <a href="/privacy">プライバシーポリシー</a>
          </p>
        </div>
      </footer>

      <StickyCta />
    </main>
  );
}
