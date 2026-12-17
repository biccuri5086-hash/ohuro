import Image from "next/image";
import type { Metadata } from "next";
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
import { ArrowRight, DoorIllustration, FlashBurst, KeyIllustration } from "@/components/lp2/Scenes";
import s from "./yado.module.css";

export const metadata: Metadata = {
  title: "おふろクエスト（開発中）| おふろ、めんどい…を、ちょっとだけ冒険に。",
  description:
    "お風呂に入るきっかけを、ゆるい冒険にするアプリ（開発中）。湯宿をコーディネートして、お湯わらしと暮らそう。事前登録の特典は、無料10連ガチャと限定お湯わらし「あさひぎつね」をプレゼント予定です。",
};

const BEATS = [
  { no: "1", title: "めんどくさい夜。", sub: "「あとちょっとだけ…」が、つづく。", tone: s.toneNight },
  { no: "2", title: "タオルをパシャッ！", sub: "おふろの前に1枚。あがったあとにも1枚。", tone: s.toneYuzu },
  { no: "3", title: "カギが開く！", sub: "新しいダンジョンの扉が、ひらく。", tone: s.toneAqua },
  { no: "4", title: "湯宿がにぎやか！", sub: "冒険で見つけた家具が、ふえていく。", tone: s.tonePeach },
] as const;

const REASSURE = [
  {
    mark: "いつ撮る？",
    text: "おふろの前後に、タオルなどを各1回撮ると、新しいダンジョンが開きます。",
  },
  {
    mark: "撮り直しは？",
    text: "解放ずみのダンジョンへの再挑戦は、撮り直し不要です。",
  },
  {
    mark: "写真は？",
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

      {/* 1. ファーストビュー：夜の湯宿の入口 */}
      <header className={s.hero}>
        <div className={s.topbar}>
          <span className={s.logo}>
            <span aria-hidden="true">♨</span> おふろクエスト
          </span>
          <span className={s.devPill}>開発中・公開日未定</span>
        </div>

        <h1 className={s.heroTitle}>
          <span className={s.nb}>おふろ、めんどい…を、</span>
          <span className={s.nb}>
            ちょっとだけ<em className={s.heroEm}>冒険</em>に。
          </span>
        </h1>

        <div
          className={s.gate}
          role="img"
          aria-label="夜の湯宿の入口。のれんと行灯の横で、ゆげきつねが「まだスマホ見てる？」と声をかけているイメージ（開発中のコンセプト）"
        >
          <Image src={norenRod} alt="" className={s.gateRod} priority sizes="(min-width: 560px) 520px, 100vw" />
          <Image src={norenLeft} alt="" className={s.gateNorenL} priority sizes="120px" />
          <Image src={norenRight} alt="" className={s.gateNorenR} priority sizes="120px" />
          <FurnitureImage id="andon" decorative priority sizes="90px" className={s.gateAndon} />
          <CharacterImage id="yugekitsune" className={s.gateFox} priority sizes="170px" />
          <p className={s.bubble}>まだスマホ見てる？</p>
          <span className={s.gateGlow} aria-hidden="true" />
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

        <a href="#bonus" className={s.bonusChip}>
          <span className={s.bonusTag}>事前登録でプレゼント予定</span>
          <span className={s.bonusItems}>
            <Image src={gacha} alt="" className={s.bonusThumb} priority sizes="36px" />
            <span>無料10連ガチャ</span>
            <b aria-hidden="true">＋</b>
            <CharacterImage id="asahigitsune" className={s.bonusThumb} priority sizes="36px" />
            <span>あさひぎつね</span>
          </span>
        </a>

        <div className={s.heroCta}>
          <HeroCta>無料で事前登録する</HeroCta>
          <p className={s.heroSub}>メールアドレスだけ・基本プレイ無料の予定</p>
        </div>
      </header>

      {/* 2. 4拍のリズム */}
      <section className={s.section} aria-labelledby="beats-title">
        <h2 id="beats-title" className={s.secTitle}>
          <span className={s.nb}>めんどくさい夜が、</span>
          <span className={s.nb}>4拍で変わる。</span>
        </h2>

        <ol className={s.beats}>
          {BEATS.map((b, i) => (
            <li key={b.no} className={`${s.beat} ${b.tone} ${i % 2 === 1 ? s.beatFlip : ""}`}>
              <span className={s.beatNo} aria-hidden="true">
                {b.no}
              </span>
              <div className={s.beatArt} aria-hidden="true">
                {i === 0 && (
                  <>
                    <PhoneIcon className={s.artPhone} />
                    <span className={s.zzz}>…あと5分</span>
                  </>
                )}
                {i === 1 && (
                  <>
                    <PhoneIcon className={s.artPhone} />
                    <TowelIcon className={s.artTowel} />
                    <FlashBurst className={s.artFlash} />
                  </>
                )}
                {i === 2 && <KeyIllustration className={s.artKey} />}
                {i === 3 && (
                  <>
                    <FurnitureImage id="chabudai" decorative sizes="110px" className={s.artTable} />
                    <FurnitureImage id="andon" decorative sizes="60px" className={s.artLamp} />
                    <CharacterImage id="yuzunyan" className={s.artPet} sizes="96px" />
                  </>
                )}
              </div>
              <div className={s.beatText}>
                <h3 className={s.beatTitle}>{b.title}</h3>
                <p className={s.beatSub}>{b.sub}</p>
              </div>
            </li>
          ))}
        </ol>
        <p className={s.note}>※開発中の企画・イメージです。</p>
      </section>

      {/* 3. タオル＝ダンジョンのカギ・安心の説明 */}
      <section className={`${s.section} ${s.keySection}`} id="key" aria-labelledby="key-title">
        <h2 id="key-title" className={s.secTitle}>
          <span className={s.nb}>タオルをパシャッで、</span>
          <span className={s.nb}>ダンジョンのカギ！</span>
        </h2>
        <p className={s.secLead}>撮影は「見張り」じゃなくて、冒険のはじまりの合図。</p>

        <div className={s.keyFlow} aria-hidden="true">
          <div className={s.keyPanel}>
            <div className={s.keyPanelArt}>
              <PhoneIcon className={s.flowPhone} />
              <TowelIcon className={s.flowTowel} />
              <FlashBurst className={s.flowFlash} />
            </div>
            <span className={s.keyPanelLabel}>パシャッ</span>
          </div>
          <ArrowRight className={s.flowArrow} />
          <div className={s.keyPanel}>
            <div className={s.keyPanelArt}>
              <KeyIllustration className={s.flowKey} />
            </div>
            <span className={s.keyPanelLabel}>カギに</span>
          </div>
          <ArrowRight className={s.flowArrow} />
          <div className={s.keyPanel}>
            <div className={s.keyPanelArt}>
              <DoorIllustration className={s.flowDoor} />
            </div>
            <span className={s.keyPanelLabel}>扉が開く</span>
          </div>
        </div>

        <ul className={s.reassure} aria-label="タオル撮影の説明">
          {REASSURE.map((r) => (
            <li key={r.mark} className={s.reassureItem}>
              <span className={s.reassureMark}>{r.mark}</span>
              <p className={s.reassureText}>{r.text}</p>
            </li>
          ))}
        </ul>
        <p className={s.note}>※開発中の企画です。仕様は変わる場合があり、撮影は入浴したことの証明ではありません。</p>
      </section>

      {/* 4. 湯宿の広がり（3カット）＋ すぐ下に登録CTA */}
      <section className={s.section} id="yado" aria-labelledby="yado-title">
        <span className={s.ribbon}>開発中の企画・イメージ</span>
        <h2 id="yado-title" className={s.secTitle}>
          <span className={s.nb}>集めて、飾って、</span>
          <span className={s.nb}>湯宿をじぶん色に。</span>
        </h2>

        <ol className={s.cuts}>
          <li className={s.cut}>
            <div className={s.cutArt} aria-hidden="true">
              <CharacterImage id="rakkoru" className={s.cutImgA} sizes="96px" />
              <CharacterImage id="ryuusei" className={s.cutImgB} sizes="96px" />
            </div>
            <div>
              <span className={s.cutNo}>1</span>
              <h3 className={s.cutTitle}>冒険で素材を集める</h3>
              <p className={s.cutText}>お湯わらしといっしょに、ゆるっと冒険。</p>
            </div>
          </li>
          <li className={s.cut}>
            <div className={s.cutArt} aria-hidden="true">
              <Image src={gacha} alt="" className={s.cutGacha} sizes="84px" />
              <FurnitureImage id="tansu" decorative className={s.cutTansu} sizes="84px" />
            </div>
            <div>
              <span className={s.cutNo}>2</span>
              <h3 className={s.cutTitle}>家具や衣装を仕立てる</h3>
              <p className={s.cutText}>ゲーム内コインで、ガチャも。コツコツ集めて、そろえていく。</p>
            </div>
          </li>
          <li className={s.cut}>
            <div className={`${s.cutArt} ${s.cutRoom}`} aria-hidden="true">
              <FurnitureImage id="marumado" decorative sizes="70px" className={s.roomWindow} />
              <FurnitureImage id="bookshelf" decorative sizes="90px" className={s.roomShelf} />
              <FurnitureImage id="rattan-chair" decorative sizes="80px" className={s.roomChair} />
              <CharacterImage id="yuzukapi" className={s.roomPet} sizes="80px" />
            </div>
            <div>
              <span className={s.cutNo}>3</span>
              <h3 className={s.cutTitle}>湯宿に飾って、着せ替え</h3>
              <p className={s.cutText}>家具を並べて、お湯わらしを着せ替えて、お気に入りの空間に。</p>
            </div>
          </li>
        </ol>
        <p className={s.calm}>基本無料で、ふだんの家具や衣装もコツコツ集められる予定です。（内容・課金の有無は未定）</p>
        <p className={s.note}>※開発中の企画・イメージです。画像は現時点のコンセプトで、実際の機能や見た目は変わる場合があります。</p>

        <div className={s.midCta}>
          <p className={s.midCtaText}>湯宿づくり、公開したらすぐ遊びたい！</p>
          <InlineCta className="button-primary button-block">無料で事前登録する</InlineCta>
        </div>
      </section>

      {/* 5. 特典の再掲 ＋ 登録フォーム */}
      <section className={`${s.section} ${s.signup}`} id="bonus" aria-labelledby="signup-title">
        <h2 id="signup-title" className={s.secTitle}>
          <span className={s.nb}>事前登録で、</span>
          <span className={s.nb}>プレゼント予定！</span>
        </h2>

        <div className={s.rewardRow}>
          <div className={s.reward}>
            <Image src={gacha} alt="無料10連ガチャの機械（開発中のコンセプト）" className={s.rewardImg} sizes="120px" />
            <b>無料10連ガチャ</b>
          </div>
          <div className={`${s.reward} ${s.rewardLimited}`}>
            <span className={s.limitedTag}>限定</span>
            <CharacterImage id="asahigitsune" className={s.rewardImg} sizes="120px" />
            <b>
              <small>限定お湯わらし</small>
              <br />
              あさひぎつね
            </b>
          </div>
        </div>
        <p className={s.note}>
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
      </section>

      {/* 6. FAQ */}
      <section className={s.section} id="faq" aria-labelledby="faq-title">
        <h2 id="faq-title" className={s.secTitle}>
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
      </section>

      <footer className={s.footer}>
        <p>画像はすべて開発中のコンセプトイメージです。内容は変更になる場合があります。</p>
        <p>
          <a href="/privacy">プライバシーポリシー</a>
        </p>
      </footer>

      <StickyCta />
    </main>
  );
}
