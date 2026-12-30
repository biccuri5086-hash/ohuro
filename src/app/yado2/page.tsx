import Image, { type StaticImageData } from "next/image";
import { Fragment, type CSSProperties } from "react";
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
import { HeroCta, PageViewTracker, ScrollTracker, TrackedSignupForm } from "@/components/lp/Tracking";
import { PlayTabs } from "@/components/lp2/PlayTabs";
import { RoomPlayground } from "@/components/lp2/RoomPlayground";
import { StickyAfterFlow } from "@/components/lp2/StickyAfterFlow";
import { Portrait } from "@/components/lp2/battle/art";
import { BattleDemo } from "@/components/lp2/battle/Battle";
import { BATTLE_KEY, BG, CHAR, LOGO_WORDMARK, DIVIDER, DRESSING_ART, FLOW, FLOW_PLATFORM, PROP, STORY_TOWN, TOWEL_ART } from "@/components/lp2/assets";
import { BONUS_FREE_ITEM_NOTE } from "@/lib/lp/bonus-copy";
import { LP_LATER_NOTE, LP_SHOW_BATTLE } from "@/lib/lp-flags";
import { getPublicSignupCount } from "@/server/waitlist/public-count";
import { REWARD_LP_LINE } from "@/lib/waitlist/reward";
import s from "./yado2.module.css";

// 登録者数を約10分ごとに数え直す（仮。D-233-1）
export const revalidate = 600;

export const metadata: Metadata = {
  title: "おふろクエスト（開発中）| おふろ、めんどい…を、冒険にするアプリ。",
  description:
    "お風呂に入るきっかけを、ゆるい冒険にするアプリ（開発中）。事前登録の特典は、無料10連ガチャと限定お湯わらし「あさひぎつね」をプレゼント予定です。",
};

// 質問は、不安の大きい順（お金 → 写真 → 時期 → メール）。
const FAQ = [
  {
    q: "無料ですか？",
    a: "基本無料で遊べる予定です。月額パス（590円の予定）と限定衣装（500円〜の予定）は、任意のものとして検討中です。家具は、事前登録のおまけを除いて、すべてコインで買える予定です。",
  },
  {
    q: "メールは何が届く？ やめられる？",
    a: "先行公開（検討中）の約1週間前と、リリース日が決まったときに、お知らせする予定です。メールの配信停止リンクから、いつでも止められます。",
  },
  { q: "いつ公開？ 対応機種は？", a: "2027年春ごろの公開を予定しています。iPhone・Android向けです。" },
  {
    q: "写真は、どこかに送られますか？",
    a: "いいえ。写真は端末の外に出ません。サーバーにも、外部のAIにも送りません。撮らなくても遊べますし、入浴の証明にも使いません。",
  },
] as const;

// 人数のおまけ（予定）。D-233-1（D-213-5 の「やめる」を、/yado2 について変える）。
const MILESTONES = [
  { n: "50人", t: "10連ガチャをもう1回", art: "gacha" },
  { n: "100人", t: "15,000コイン", art: "coin" },
  { n: "150人", t: "限定の家具", art: "chair" },
] as const;

// バトル・洞窟・敵（やみの精）にふれる文と絵は、LP_SHOW_BATTLE が false のあいだ（凍結 D-323-2）は出さない。
// 「冒険に出る」の段（絵に洞窟とやみの精が描かれている）は、段ごと出さない（洞窟も隠す。相談役の発言 2026-12-29）
const FLOW_STEPS_ALL: { title: string; note: string; img: StaticImageData; battleOnly?: true }[] = [
  { title: "おふろに入る", note: LP_SHOW_BATTLE ? "入ったら自分で記録。\n洞窟のカギがもらえる。" : "入ったら、\n自分で記録するだけ。", img: FLOW.bath },
  { title: "冒険に出る", note: LP_SHOW_BATTLE ? "カギで洞窟へ。\nやみの精とバトル。" : "カギで洞窟へ。", img: FLOW.adventure, battleOnly: true },
  { title: "コインがたまる", note: LP_SHOW_BATTLE ? "バトルやミッションで、\nコインがもらえる。" : "おふろの記録で、\nコインがもらえる。", img: FLOW.coin },
  { title: "コインをつかう", note: "ガチャ・家具・育成で、\n湯宿がにぎやかに。", img: FLOW.use },
];
const FLOW_STEPS = FLOW_STEPS_ALL.filter((st) => LP_SHOW_BATTLE || !st.battleOnly);

function Milestones({ count }: { count: number | null }) {
  return (
    <div className={s.extra}>
      {count !== null ? (
        <p className={s.nowCount}>
          いまの登録 <b>{count.toLocaleString("ja-JP")}</b>人
        </p>
      ) : null}
      <p>登録が増えると、おまけも増える予定です（人数は目標）。</p>
      <ul>
        {MILESTONES.map((m) => (
          <li key={m.n}>
            <span className={s.extraArt} aria-hidden="true">
              {m.art === "gacha" ? (
                <Image src={gacha} alt="" width={512} height={512} sizes="48px" />
              ) : m.art === "chair" ? (
                <FurnitureImage id="rattan-chair" decorative sizes="48px" />
              ) : (
                <span className={s.coin} />
              )}
            </span>
            <b>{m.n}</b>
            <span>{m.t}</span>
          </li>
        ))}
      </ul>
      <details className={s.extraMore}>
        <summary>人数の数え方・受け取り方</summary>
        <p>
          人数は、メールの確認まで終えた人の数です。おまけは、事前登録したみんなに届く予定です。特典もおまけも、登録したメールアドレスで受け取る予定です（メールの配信停止・登録データの削除をした方は受け取れません）。
        </p>
      </details>
    </div>
  );
}

/**
 * 節と節の境目。上の色から下の色へ、約48pxかけて混ぜる（高さ0で、前後の節に少し重なる）。
 * art に絵（DIVIDER）が入っていれば、グラデーションの代わりにその絵を敷く。
 */
function Seam({ from, to, shape, art }: { from: string; to: string; shape: "flat" | "slant"; art?: StaticImageData | null }) {
  return (
    <div className={`${s.blend} ${s[`blend_${art ? "flat" : shape}`]} ${art ? s.blendHasArt : ""}`} style={{ "--a": from, "--b": to } as CSSProperties} aria-hidden="true">
      {art ? <Image src={art} alt="" sizes="560px" className={s.blendArt} /> : null}
    </div>
  );
}

export default async function Yado2Lp() {
  const signupCount = await getPublicSignupCount();
  // 運営者と連絡先は、プライバシーポリシー・確認メールと同じ環境変数から表示する（未設定の間は出さない）
  const operator = process.env.OPERATOR_NAME?.trim() || null;
  const contact = process.env.OPERATOR_CONTACT?.trim() || null;

  return (
    <main className={s.page}>
      <PageViewTracker />
      <ScrollTracker />

      {/* ───── 1. 最初の画面：夜の湯宿の門。ロゴ → 一言 → あらすじ → 登録 ───── */}
      <header className={s.hero}>
        <div className={s.heroArt}>
          {/* 最初の絵は「洞窟のカギをかかげる」場面（洞窟へ行く遊びの約束）のため、凍結 D-323-2 のあいだは、夜の湯宿の入口の絵（既存）と、ゆのすけに替える */}
          {LP_SHOW_BATTLE ? (
          <Image
            src={BG.heroKey}
            alt="夜の湯宿の前で、金色のカギをかかげる、ゆのすけ（お湯わらしのイメージ・開発中のコンセプト）。右奥に光る洞窟、左にかげの精。"
            fill
            priority
            sizes="(min-width: 600px) 560px, 100vw"
            className={`${s.fill} ${s.heroArtImg}`}
          />
          ) : (
            <>
              <Image src={BG.gateNight} alt="" fill priority sizes="(min-width: 600px) 560px, 100vw" className={`${s.fill} ${s.heroGateImg}`} />
              <Image src={CHAR.yuno} alt="夜の湯宿の入口で待つ、ゆのすけ（お湯わらしのイメージ・開発中のコンセプト）" priority sizes="190px" className={s.heroFox} />
            </>
          )}
          <div className={s.heroShade} aria-hidden="true" />
          <div className={s.logoBox}>
            <span className={s.logoGlow} aria-hidden="true" />
            <span className={`${s.steam} ${s.steam1}`} aria-hidden="true" />
            <span className={`${s.steam} ${s.steam2}`} aria-hidden="true" />
            <span className={`${s.steam} ${s.steam3}`} aria-hidden="true" />
            <Image src={LOGO_WORDMARK} alt="おふろクエスト" width={720} height={579} priority sizes="184px" className={s.logo} />
          </div>
        </div>

        <div className={s.heroCard}>
          <h1 className={s.h1}>
            <span className={s.nb}>おふろ、めんどい…を、</span>
            <span className={s.nb}>冒険にするアプリ。</span>
          </h1>
          <p className={s.genre}>
            <span className={s.nb}>おふろに入ると、</span>
            <span className={s.nb}>{LP_SHOW_BATTLE ? "洞窟のカギがもらえるRPG" : "コインで町がにぎやかになるRPG"}</span>
          </p>
          <HeroCta>無料で事前登録する</HeroCta>
          <a href="#bonus" className={s.bonusLink}>
            <Image src={gacha} alt="" width={512} height={512} sizes="30px" />
            <CharacterImage id="asahigitsune" className="" sizes="30px" />
            <span>特典予定：無料10連＋あさひぎつね</span>
          </a>
          <p className={s.devNote}>
            <b>開発中</b>
            <span>2027年春ごろ公開予定・基本無料の予定</span>
          </p>
        </div>
      </header>

      {/* ───── 1.5 お湯わらしの説明（最初に。主役を先に知ってもらう） ───── */}
      <section className={s.wara} aria-labelledby="wara-title">
        <div className={s.waraIn}>
          <h2 id="wara-title" className={`${s.h2} ${s.h2Light}`}>
            お湯わらしって？
          </h2>
          <p className={s.waraLead}>湯けむりから生まれた、いっしょに冒険する仲間。</p>

          <div
            className={s.triWrap}
            role="img"
            aria-label={LP_SHOW_BATTLE ? "属性は三すくみ。水は泡に強く、泡はお湯に強く、お湯は水に強い。" : "お湯わらしの、ゆのすけ（お湯）・みずはね（水）・あわもこ（泡）"}
          >
            {/* 三角形の矢印。向きは、おためしバトルの計算（battle/engine.ts の BEATS）とそろえる。相性はバトルの決まりなので、凍結 D-323-2 のあいだは出さない */}
            {LP_SHOW_BATTLE ? (
            <svg className={s.triArrows} viewBox="0 0 320 290" aria-hidden="true">
              <defs>
                <marker id="w2-arrow" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="3.6" markerHeight="3.6" orient="auto">
                  <path d="M0,0 L10,5 L0,10 z" fill="#ffc861" />
                </marker>
              </defs>
              <g stroke="#ffc861" strokeWidth="6" strokeLinecap="round" fill="none" markerEnd="url(#w2-arrow)">
                <path d="M106 92 L66 146" />
                <path d="M254 146 L214 92" />
                <path d="M116 206 L206 206" />
              </g>
            </svg>
            ) : null}
            <span className={`${s.triNode} ${s.triTop}`}>
              <Portrait id="yuno" element="hot" label="ゆ" className={s.triImg} />
              <b className={s.triName}>ゆのすけ</b>
              <em className={s.elH}>お湯</em>
            </span>
            <span className={`${s.triNode} ${s.triLeft}`}>
              <Portrait id="mizuhane" element="water" label="み" className={s.triImg} />
              <b className={s.triName}>みずはね</b>
              <em className={s.elW}>水</em>
            </span>
            <span className={`${s.triNode} ${s.triRight}`}>
              <Portrait id="awamoko" element="foam" label="あ" className={s.triImg} />
              <b className={s.triName}>あわもこ</b>
              <em className={s.elF}>泡</em>
            </span>
          </div>
          {LP_SHOW_BATTLE ? <p className={s.triNote}>矢印の先に、強い。</p> : null}
        </div>
      </section>

      {/* ───── 1.6 物語（だれの話かを知ったすぐ後に。カギの理由が、次の「流れ」へつながる） ───── */}
      <section className={s.story} aria-labelledby="world-title">
        <h2 id="world-title" className={`${s.h2} ${s.h2Light}`}>
          おふろクエストの物語
        </h2>
        {/* やみの精の存在と設定（絵も）は、凍結 D-323-2 のあいだも見せる（相談役の発言 2026-12-29）。
            隠すのは、洞窟へ行く・戦うという遊びの約束だけ（洞窟の文を、町を直して大きくする話に替える） */}
        <Image
          src={STORY_TOWN}
          alt={LP_SHOW_BATTLE ? "夜の温泉の町。左半分は洞窟の番人の黒いもやに包まれ、右の手前から、ゆのすけが町を見つめている（開発中のイメージ）" : "夜の温泉の町。左半分はやみの精の黒いもやに包まれ、右の手前から、ゆのすけが町を見つめている（開発中のイメージ）"}
          sizes="(min-width: 600px) 520px, 100vw"
          className={s.town}
        />
        <ul className={s.lore}>
          <li>「やみの精」が、町のお湯をよごしている。</li>
          <li>{LP_SHOW_BATTLE ? "すみかの夜の洞窟へ行くには、カギが必要。" : "いまは、おふろでためたコインで、町を直して大きくしよう。"}</li>
          <li>「湯の力」で、町を取り戻そう。</li>
          {/* 大元のやみの精は、いずれ倒しに行く相手として見せる（物語の一文。戦いの機能を「追加予定」とは約束しない。D-327-1 の 6） */}
          {LP_SHOW_BATTLE ? null : <li>いつかは、大元のやみの精のもとへ。</li>}
        </ul>
      </section>
      <Seam from="#1d2766" to="#fbf4e6" shape="flat" art={DIVIDER.roofSteam} />

      {/* ───── 2. ゲームの流れ：1本の縦の流れ（全部が一度に見える） ───── */}
      <section className={s.flow} aria-labelledby="flow-title">
        <h2 id="flow-title" className={s.h2}>
          ゲームの流れ
        </h2>
        <ol className={s.vflow}>
          {FLOW_STEPS.map((st, i) => (
            <Fragment key={st.title}>
              {i > 0 ? (
                <li className={s.varrow} aria-hidden="true">
                  <i>▼</i>
                </li>
              ) : null}
              <li className={s.vcard}>
                <span className={s.vno} aria-hidden="true">
                  {i + 1}
                </span>
                <span className={s.vdisc}>
                  <Image src={FLOW_PLATFORM} alt="" sizes="92px" className={s.vplatform} aria-hidden="true" />
                  <Image src={st.img} alt="" sizes="88px" className={s.vimg} />
                  {/* 洞窟のカギの絵は、凍結 D-323-2 のあいだは出さない */}
                  {i === 0 && LP_SHOW_BATTLE ? <Image src={PROP.key} alt="" sizes="40px" className={s.vkey} /> : null}
                </span>
                <span className={s.vtext}>
                  <b>{st.title}</b>
                  <span>{st.note}</span>
                </span>
              </li>
            </Fragment>
          ))}
        </ol>
        <p className={s.loop}>{LP_SHOW_BATTLE ? "つぎのおふろで、また冒険へ。" : "つぎのおふろで、町がまたにぎやかに。"}</p>
        {/* 冒険（洞窟・やみの精）の説明への注記（D-323-7 の 1）。町づくりの説明（物語の節）には付けない。
            凍結 D-323-2 のあいだは出さない（順次追加とは約束しない。相談役の発言 2026-12-29。D-327-1 の 6） */}
        {LP_SHOW_BATTLE ? (
          <p className={s.laterNote} data-later-note="">
            {LP_LATER_NOTE}
          </p>
        ) : null}
        <div id="flow-end" />
      </section>
      <Seam from="#fbf4e6" to="#1b1f6b" shape="flat" art={DIVIDER.mist} />

      {/* ───── 7. 特典 ＋ 登録（ここから最後まで、ひとつづき） ───── */}
      <section className={s.night} id="bonus" aria-labelledby="signup-title">
        <Image src={BG.nightSky} alt="" fill sizes="(min-width: 600px) 560px, 100vw" className={s.fill} style={{ objectPosition: "50% 60%" }} />
        <div className={s.nightIn}>
          <h2 id="signup-title" className={`${s.h2} ${s.h2Light}`}>
            <span className={s.nb}>事前登録で、</span>
            <span className={s.nb}>プレゼント予定！</span>
          </h2>
          <div className={s.gifts}>
            <figure className={s.gift}>
              <span className={s.giftGlow} aria-hidden="true" />
              <Image src={gacha} alt="無料10連ガチャの機械（開発中のコンセプト）" width={512} height={512} sizes="120px" className={s.giftImg} />
              <figcaption>
                <b>無料10連</b>ガチャ
              </figcaption>
            </figure>
            <span className={s.plus} aria-hidden="true">＋</span>
            <figure className={s.gift}>
              <span className={s.giftGlow} aria-hidden="true" />
              <CharacterImage id="asahigitsune" className={s.giftImg} sizes="120px" />
              <figcaption>
                <small>限定お湯わらし</small>
                <b>あさひぎつね</b>
              </figcaption>
            </figure>
          </div>
          <p className={s.asahi}>あさひぎつねは、ゆのすけの親友（お湯属性）。</p>
          <p className={s.freeNote}>{BONUS_FREE_ITEM_NOTE}</p>

          <div id="signup" className={s.formBox}>
            <p className={s.formGift}>
              <Image src={gacha} alt="" width={512} height={512} sizes="34px" />
              <CharacterImage id="asahigitsune" className="" sizes="34px" />
              <span>特典予定：無料10連＋あさひぎつね</span>
            </p>
            <p className="signup-condition">{REWARD_LP_LINE}</p>
            <TrackedSignupForm />
          </div>
          <Milestones count={signupCount} />
        </div>
      </section>

      {/* ───── 4. パシャリボーナス（絵本の1ページ ＋ 安心の3行） ───── */}
      <section className={s.pasha} id="key" aria-labelledby="pasha-title">
        <h2 id="pasha-title" className={`${s.h2} ${s.h2Light}`}>
          <span className={s.nb}>おふろの前に、</span>
          <span className={s.nb}>タオルをパシャリ。</span>
        </h2>
        <article className={`${s.panel} ${s.panelPhoto}`}>
          <div className={s.bgClip}>
            <Image src={DRESSING_ART} alt="" fill sizes="(min-width: 600px) 520px, 100vw" className={s.fill} style={{ objectPosition: "50% 90%" }} />
          </div>
          <div className={s.art} aria-hidden="true">
            <Image src={TOWEL_ART} alt="" width={640} height={640} sizes="230px" className={s.pTowel} />
          </div>
        </article>
        <div className={s.pashaCard}>
          <p className={s.chip}>パシャリボーナス：コイン25％アップ（仮）</p>
          <p className={s.pashaWhy}>
            <span>タオルを用意できたら、おふろへの一歩。</span>
            <span>その一歩を応援する、小さなボーナスです。</span>
          </p>
          <ul className={s.pashaSafe} aria-label="写真について">
            <li>撮らなくても、OK</li>
            <li>写真は、端末の外に出ません</li>
            <li>入浴の証明ではありません</li>
          </ul>
        </div>
      </section>

      {/* ───── 5. 遊んでみよう（登録なし）：おためしバトル／湯宿を試す。おためしバトルは凍結 D-323-2 のあいだ出さない（湯宿を試すだけ） ───── */}
      <section className={s.play} id="play" aria-labelledby="play-title">
        <div className={s.veil} aria-hidden="true" />
        <div className={s.onDark}>
          <h2 id="play-title" className={`${s.h2} ${s.h2Light}`}>
            遊んでみよう
          </h2>
        </div>
        <PlayTabs
          className={s.tabs}
          barClassName={s.tabBar}
          tabClassName={s.tab}
          tabOnClassName={s.tabOn}
          battle={
            LP_SHOW_BATTLE ? (
            <BattleDemo
              coachOnStage
              introArt={
                <span className={s.battleKey}>
                  <Image src={BATTLE_KEY} alt="洞窟の前で、ゆのすけとあわもこが、洞窟の番人と向き合っている（イメージの絵）" sizes="(min-width: 600px) 520px, 92vw" />
                  <small>イメージ</small>
                </span>
              }
            />
            ) : null
          }
          yado={
            <div className={s.paperPlay}>
              <RoomPlayground />
            </div>
          }
        />
        <p className={s.backToSignup}>
          <a href="#signup">無料で事前登録する</a>
        </p>
      </section>
      <Seam from="#141a45" to="#fbf4e6" shape="flat" art={DIVIDER.roofSteam} />

      {/* ───── 7. よくある質問 ───── */}
      <section className={s.faqSection} id="faq" aria-labelledby="faq-title">
        <h2 id="faq-title" className={s.h2}>
          よくある質問
        </h2>
        <div className={s.faq}>
          {FAQ.map((item, i) => (
            <details key={item.q} className={s.faqItem} open={i === 0}>
              <summary className={s.faqQ}>{item.q}</summary>
              <p className={s.faqA}>{item.a}</p>
            </details>
          ))}
        </div>
      </section>

      <footer className={s.footer}>
        <Image src={LOGO_WORDMARK} alt="おふろクエスト" width={120} height={97} sizes="110px" className={s.footLogo} />
        <p>2027年春ごろ公開予定の、開発中のアプリです。内容・価格・時期は、変わる場合があります。</p>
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
      </footer>

      <StickyAfterFlow afterId="flow-end" />
    </main>
  );
}
