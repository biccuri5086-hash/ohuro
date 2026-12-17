import Image from "next/image";
import type { Metadata } from "next";
import "@fontsource/dela-gothic-one/japanese-400.css";
import "@fontsource/dela-gothic-one/latin-400.css";
import "@fontsource/zen-maru-gothic/japanese-500.css";
import "@fontsource/zen-maru-gothic/japanese-700.css";
import "@fontsource/zen-maru-gothic/latin-500.css";
import "@fontsource/zen-maru-gothic/latin-700.css";
import gacha from "@/assets/props/gacha.webp";
import norenLeft from "@/assets/furniture/noren-left.webp";
import norenRight from "@/assets/furniture/noren-right.webp";
import norenRod from "@/assets/furniture/noren-rod.webp";
import { CharacterImage } from "@/components/lp/Characters";
import { FurnitureImage } from "@/components/lp/Furniture";
import { PhoneIcon, TowelIcon } from "@/components/lp/Illustrations";
import { HeroCta, PageViewTracker, ScrollTracker, StickyCta, TrackedSignupForm } from "@/components/lp/Tracking";
import { InlineCta } from "@/components/lp2/Cta";
import { TRIAL_LINKS } from "@/components/lp2/config";
import { DoorIllustration, FlashBurst, KeyIllustration, Steam } from "@/components/lp2/Scenes";
import s from "./yado.module.css";

export const metadata: Metadata = {
  title: "おふろクエスト（開発中）| おふろ、めんどい…を、ちょっとだけ冒険に。",
  description:
    "お風呂に入るきっかけを、ゆるい冒険にするアプリ（開発中）。湯宿をコーディネートして、お湯わらしと暮らそう。事前登録の特典は、無料10連ガチャと限定お湯わらし「あさひぎつね」をプレゼント予定です。",
};

const REASSURE = [
  {
    head: "いつ撮るの？",
    text: "おふろの前後に、タオルなどを各1回撮ると、新しいダンジョンが開きます。",
  },
  {
    head: "撮り直しは？",
    text: "解放ずみのダンジョンへの再挑戦は、撮り直し不要です。",
  },
  {
    head: "写真はどうなるの？",
    text: "写真は端末の中だけで扱う設計方針です（外部サーバーへ送らず、保存もしない前提で開発中）。人や身体を撮る必要はありません。",
  },
] as const;

const FAQ = [
  {
    q: "無料で遊べますか？",
    a: "基本無料で遊べる予定です。追加の有料要素は検討中で、内容・価格は未定です。",
  },
  {
    q: "タオルの撮影は毎回必要ですか？",
    a: "おふろの前後に各1回の撮影を予定しています。解放ずみのダンジョンへの再挑戦は、撮り直し不要の予定です。撮影しない日の細かい扱いは、まだ決まっていません。",
  },
  {
    q: "写真はどこに送られますか？",
    a: "事前登録に写真は必要ありません。アプリの写真は、スマートフォンの中だけで扱い、外部のAIサービスやサーバーには送らない設計方針です。開発中のため、詳細は変更になる場合があります。撮影は入浴を証明するものではありません。",
  },
  {
    q: "いつ公開されますか？",
    a: "未定です。公開が決まったら、事前登録した方にメールでお知らせします。",
  },
  {
    q: "iPhone・Androidで使えますか？",
    a: "iPhone・Android 向けのアプリとして開発しています。App Store・Google Play での公開を目指していますが、時期や対応する機種・OS は未定です。",
  },
  {
    q: "事前登録すると何が届きますか？",
    a: "確認メールと、公開のお知らせなどリリースに関する情報が届きます。任意の項目にチェックした場合のみ、そのほかのお知らせも届きます。",
  },
  {
    q: "登録は解除できますか？",
    a: "はい。届いたメールのリンクから、いつでも配信停止・登録データの削除ができます。",
  },
] as const;

export default function YadoLp() {
  const hasTrial = TRIAL_LINKS.yado !== null || TRIAL_LINKS.battle !== null;

  return (
    <main className={s.page}>
      <PageViewTracker />
      <ScrollTracker />

      {/* 1. 玄関：夜の湯宿の入口 */}
      <header className={s.hero}>
        <div className={s.inner}>
          <div className={s.topbar}>
            <span className={s.logo}>おふろクエスト</span>
            <span className={s.devText}>開発中のアプリです・公開日未定</span>
          </div>

          <h1 className={s.heroTitle}>
            <span className={s.nb}>おふろ、めんどい…を、</span>
            <span className={s.nb}>ちょっとだけ冒険に。</span>
          </h1>

          <div
            className={s.gate}
            role="img"
            aria-label="夜の湯宿の入口。大きなのれんと行灯のそばで、ゆげきつねが「そろそろ、おふろの時間かも？」と声をかけているイメージ（開発中のコンセプト）"
          >
            <span className={s.gateWall} aria-hidden="true" />
            <span className={s.gateGlow} aria-hidden="true" />
            <Steam className={s.steamA} />
            <Steam className={s.steamB} />
            <Image src={norenRod} alt="" className={s.gateRod} priority sizes="(min-width: 560px) 560px, 100vw" />
            <Image src={norenLeft} alt="" className={s.gateNorenL} priority sizes="170px" />
            <Image src={norenRight} alt="" className={s.gateNorenR} priority sizes="170px" />
            <FurnitureImage id="andon" decorative priority sizes="120px" className={s.gateAndon} />
            <CharacterImage id="yugekitsune" className={s.gateFox} priority sizes="240px" />
            <span className={s.gateFloor} aria-hidden="true" />
          </div>

          <p className={s.heroLead}>
            湯宿を飾って、お湯わらしと冒険する
            <br />
            ゆるゆるRPG（開発中）
          </p>

          {hasTrial && (
            <div className={s.trialRow}>
              {TRIAL_LINKS.yado && (
                <a href={TRIAL_LINKS.yado} className={s.trialBtn}>
                  湯宿を試す
                </a>
              )}
              {TRIAL_LINKS.battle && (
                <a href={TRIAL_LINKS.battle} className={s.trialBtn}>
                  おためしバトル
                </a>
              )}
            </div>
          )}

          <div className={s.heroCta}>
            <HeroCta>無料で事前登録する</HeroCta>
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

      {/* 2. 夜の会話：ゆげきつねとの掛け合い */}
      <section className={s.talk} aria-labelledby="talk-title">
        <div className={s.inner}>
          <h2 id="talk-title" className={s.srOnly}>
            めんどくさい夜の会話
          </h2>
          <div className={s.talkRow}>
            <CharacterImage id="yugekitsune" className={s.talkFace} sizes="64px" />
            <p className={`${s.bubble} ${s.bubbleFox}`}>そろそろ、おふろの時間かも？</p>
          </div>
          <div className={`${s.talkRow} ${s.talkYou}`}>
            <p className={`${s.bubble} ${s.bubbleYou}`}>わかってる…あと1本だけ見たら…</p>
          </div>
          <div className={s.talkRow}>
            <CharacterImage id="yugekitsune" className={s.talkFace} sizes="64px" />
            <p className={`${s.bubble} ${s.bubbleFox}`}>わかる〜。だから、カギを用意しといたよ。</p>
          </div>
        </div>
      </section>

      {/* 3. 4拍：めんどい → パシャッ → カギ → にぎやか */}
      <section className={s.beats} aria-labelledby="beats-title">
        <h2 id="beats-title" className={s.srOnly}>
          めんどくさい夜が、4拍で変わる
        </h2>

        <div className={`${s.beat} ${s.beat1}`}>
          <div className={s.inner}>
            <p className={s.beatWord}>めんどくさい夜。</p>
            <p className={s.beatSub}>「あとちょっとだけ…」が、つづく。</p>
            <div className={s.beatArt} aria-hidden="true">
              <PhoneIcon className={s.b1Phone} />
              <span className={s.b1Zzz}>…あと5分</span>
            </div>
          </div>
        </div>

        <div className={`${s.beat} ${s.beat2}`}>
          <div className={s.inner}>
            <p className={s.beatWord}>タオルを、パシャッ！</p>
            <p className={s.beatSub}>おふろの前に1枚。あがったあとにも1枚。</p>
            <div className={s.beatArt} aria-hidden="true">
              <PhoneIcon className={s.b2Phone} />
              <TowelIcon className={s.b2Towel} />
              <FlashBurst className={s.b2Flash} />
            </div>
          </div>
        </div>

        <div className={`${s.beat} ${s.beat3}`}>
          <div className={s.inner}>
            <p className={s.beatWord}>カギが、開く！</p>
            <p className={s.beatSub}>新しいダンジョンの扉が、ひらく。</p>
            <div className={s.beatArt} aria-hidden="true">
              <KeyIllustration className={s.b3Key} />
            </div>
          </div>
        </div>

        <div className={`${s.beat} ${s.beat4}`}>
          <div className={s.inner}>
            <p className={s.beatWord}>湯宿が、にぎやか！</p>
            <p className={s.beatSub}>冒険で見つけた家具が、ふえていく。</p>
            <div className={s.beatArt} aria-hidden="true">
              <FurnitureImage id="chabudai" decorative sizes="150px" className={s.b4Table} />
              <FurnitureImage id="andon" decorative sizes="70px" className={s.b4Lamp} />
              <CharacterImage id="yuzunyan" className={s.b4Pet} sizes="110px" />
            </div>
          </div>
        </div>

        <div className={s.inner}>
          <p className={s.noteLight}>※開発中の企画・イメージです。</p>
        </div>
      </section>

      {/* 4. タオル＝ダンジョンのカギ・安心の説明 */}
      <section className={s.key} id="key" aria-labelledby="key-title">
        <div className={s.inner}>
          <h2 id="key-title" className={s.title}>
            <span className={s.nb}>タオルをパシャッ、は</span>
            <span className={s.nb}>ダンジョンのカギ。</span>
          </h2>
          <p className={s.lead}>撮影は見張りじゃなくて、冒険のはじまりの合図です。</p>

          <div className={s.strip} aria-hidden="true">
            <div className={s.panel}>
              <div className={s.panelArt}>
                <PhoneIcon className={s.pPhone} />
                <TowelIcon className={s.pTowel} />
                <FlashBurst className={s.pFlash} />
              </div>
              <span className={s.panelCap}>パシャッ</span>
            </div>
            <div className={s.panel}>
              <div className={s.panelArt}>
                <KeyIllustration className={s.pKey} />
              </div>
              <span className={s.panelCap}>カギになる</span>
            </div>
            <div className={s.panel}>
              <div className={s.panelArt}>
                <DoorIllustration className={s.pDoor} />
              </div>
              <span className={s.panelCap}>扉が開く</span>
            </div>
          </div>

          <dl className={s.reassure} aria-label="タオル撮影の説明">
            {REASSURE.map((r) => (
              <div key={r.head} className={s.reassureRow}>
                <dt>{r.head}</dt>
                <dd>{r.text}</dd>
              </div>
            ))}
          </dl>
          <p className={s.note}>※開発中の企画です。仕様は変わる場合があり、撮影は入浴したことの証明ではありません。</p>
        </div>
      </section>

      {/* 5. 湯宿の広がり ＋ すぐ下に登録CTA */}
      <section className={s.yado} id="yado" aria-labelledby="yado-title">
        <div className={s.inner}>
          <h2 id="yado-title" className={s.title}>
            <span className={s.nb}>集めて、飾って、</span>
            <span className={s.nb}>湯宿をじぶん色に。</span>
          </h2>
        </div>

        <div
          className={s.room}
          role="img"
          aria-label="丸窓・本棚・行灯・ちゃぶ台・籐の椅子が並ぶ湯宿の部屋に、ゆずにゃんとゆずかぴがいるイメージ（開発中のコンセプト）"
        >
          <span className={s.roomWall} aria-hidden="true" />
          <span className={s.roomFloor} aria-hidden="true" />
          <FurnitureImage id="marumado" decorative sizes="140px" className={s.rMarumado} />
          <FurnitureImage id="hanakazari" decorative sizes="60px" className={s.rHana} />
          <FurnitureImage id="bookshelf" decorative sizes="170px" className={s.rShelf} />
          <FurnitureImage id="andon" decorative sizes="70px" className={s.rLamp} />
          <FurnitureImage id="chabudai" decorative sizes="170px" className={s.rTable} />
          <FurnitureImage id="rattan-chair" decorative sizes="150px" className={s.rChair} />
          <CharacterImage id="yuzunyan" className={s.rPetA} sizes="120px" />
          <CharacterImage id="yuzukapi" className={s.rPetB} sizes="110px" />
        </div>

        <div className={s.inner}>
          <ol className={s.cuts}>
            <li>
              <span className={s.cutNum} aria-hidden="true">
                1
              </span>
              <div>
                <h3>冒険で素材を集める</h3>
                <p>お湯わらしといっしょに、ゆるっと冒険。</p>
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
                <h3>家具や衣装を仕立てる</h3>
                <p>ゲーム内コインで、ガチャも。コツコツ集めて、そろえていく。</p>
              </div>
              <span className={s.cutThumbs} aria-hidden="true">
                <Image src={gacha} alt="" className={s.cutThumb} sizes="52px" />
                <FurnitureImage id="tansu" decorative className={s.cutThumb} sizes="52px" />
              </span>
            </li>
            <li>
              <span className={s.cutNum} aria-hidden="true">
                3
              </span>
              <div>
                <h3>湯宿に飾って、着せ替え</h3>
                <p>家具を並べて、お湯わらしを着せ替えて、お気に入りの空間に。</p>
              </div>
              <span className={s.cutThumbs} aria-hidden="true">
                <FurnitureImage id="hanakazari" decorative className={s.cutThumb} sizes="52px" />
                <CharacterImage id="yuzunyan" className={s.cutThumb} sizes="52px" />
              </span>
            </li>
          </ol>

          <p className={s.calm}>基本無料で、ふだんの家具や衣装もコツコツ集められる予定です。（内容・課金の有無は未定）</p>
          <p className={s.note}>
            ※開発中の企画・イメージです。画像は現時点のコンセプトで、実際の機能や見た目は変わる場合があります。
          </p>

          <div className={s.midCta}>
            <p>湯宿づくり、公開したらすぐ遊びたい！</p>
            <InlineCta className="button-primary button-block">無料で事前登録する</InlineCta>
          </div>
        </div>
      </section>

      {/* 6. 特典 ＋ 登録フォーム */}
      <section className={s.signup} id="bonus" aria-labelledby="signup-title">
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
          <p className={s.noteLight}>
            ※内容・受け取りの条件と方法は、公開時にメールでお知らせします（変更する場合があります）。配信停止・登録データの削除をした方は受け取れません。
          </p>

          <div id="signup" className={s.formBox}>
            <p className={s.formLead}>
              リリースのお知らせを、メールでお届けします。
              <br />
              <strong>届いた確認リンクを開くと、登録完了です。</strong>
            </p>
            <p className={s.formMail}>
              件名は「【おふろクエスト】事前登録の確認をお願いします」です。届かないときは、迷惑メールフォルダもご確認ください。
            </p>
            <TrackedSignupForm />
          </div>
        </div>
      </section>

      {/* 7. FAQ */}
      <section className={s.faqSection} id="faq" aria-labelledby="faq-title">
        <div className={s.inner}>
          <h2 id="faq-title" className={s.title}>
            よくある質問
          </h2>
          <div className={s.faq}>
            {FAQ.map((item) => (
              <details key={item.q} className={s.faqItem}>
                <summary className={s.faqQ}>{item.q}</summary>
                <p className={s.faqA}>{item.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <footer className={s.footer}>
        <div className={s.inner}>
          <p>画像はすべて開発中のコンセプトイメージです。内容は変更になる場合があります。</p>
          <p>
            <a href="/privacy">プライバシーポリシー</a>
          </p>
        </div>
      </footer>

      <StickyCta />
    </main>
  );
}
