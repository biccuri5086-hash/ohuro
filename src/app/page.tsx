import Image from "next/image";
import type { Metadata } from "next";
import gacha from "@/assets/props/gacha.webp";
import { CharacterImage, type CharacterId } from "@/components/lp/Characters";
import { FurnitureImage, type FurnitureId } from "@/components/lp/Furniture";
import { REWARD_LP_LINE } from "@/lib/waitlist/reward";
import { CoinIcon, PhoneIcon, TowelIcon } from "@/components/lp/Illustrations";
import { NorenIntro } from "@/components/lp/NorenIntro";
import { isLineAddFriendEnabled } from "@/lib/line/config";
import { BONUS_EMAIL_STOP_NOTE, BONUS_FREE_ITEM_NOTE, bonusNotifyNote } from "@/lib/lp/bonus-copy";
import { HeroCta, PageViewTracker, ScrollTracker, StickyCta, TrackedSignupForm } from "@/components/lp/Tracking";

export const metadata: Metadata = {
  title: "おふろクエスト（開発中）| お風呂に入るのが、ちょっと楽しみになる。",
  description:
    "お風呂に入ってコインを集めよう。かわいいお湯わらしと、あなただけのお部屋を育てるゲーム（開発中）。事前登録の特典は、無料10連ガチャと限定お湯わらし「あさひぎつね」をプレゼント予定です。",
};

const COLLECTION_CHARACTERS: { id: CharacterId; name: string; tone: string; clip?: string }[] = [
  { id: "yuzunyan", name: "ゆずにゃん", tone: "tone-yuzu" },
  { id: "rakkoru", name: "らっこる", tone: "tone-aqua", clip: "clip-right" },
  { id: "furopen", name: "ふろペン", tone: "tone-sky" },
  { id: "kuragera", name: "くらげら", tone: "tone-lavender", clip: "clip-right" },
  { id: "yugekitsune", name: "ゆげきつね", tone: "tone-peach" },
  { id: "ryuusei", name: "りゅうせい", tone: "tone-aqua" },
];

const FURNITURE_PICKUP: { id: FurnitureId; label: string }[] = [
  { id: "tansu", label: "たんす" },
  { id: "senmendai", label: "洗面台" },
  { id: "andon", label: "行灯" },
  { id: "rattan-chair", label: "籐の椅子" },
];

const FAQ = [
  {
    q: "無料で遊べますか？",
    a: "基本無料で遊べる予定です。追加キャラクターなど一部の有料要素を検討していますが、内容・価格は未定です。",
  },
  {
    q: "いつ公開されますか？",
    a: "2027年春ごろの公開を予定しています（変わる場合があります）。決まったら、事前登録した方にメールでお知らせします。",
  },
  {
    q: "iPhone・Androidで使えますか？",
    a: "iPhone・Android 向けのアプリとして開発しています。App Store・Google Play での公開を目指していますが、対応する機種・OS のバージョンは未定です。",
  },
  {
    q: "ブラウザでも遊べますか？",
    a: "アプリでの提供を予定しています。ブラウザ版の予定はありません。開発中のため、変更になる場合があります。",
  },
  {
    q: "写真を送信する必要がありますか？",
    a: "事前登録に写真は必要ありません。アプリでは入浴前後のタオル撮影を予定していますが、画像はスマートフォンの中で判定し、外部の AI サービスに送らない設計を方針としています。開発中のため、詳細は変更になる場合があります。",
  },
  {
    q: "事前登録すると何が届きますか？",
    a: "登録確認のメールと、公開のお知らせなどリリースに関する情報が届きます。任意の項目にチェックした場合のみ、そのほかのお知らせも届きます。",
  },
  {
    q: "登録は解除できますか？",
    a: "はい。届いたメールのリンクから、いつでもメールの配信停止・登録データの削除ができます。メールの登録を解除すると、事前登録の特典は受け取れません。",
  },
];

export default function Home() {
  // 運営者と連絡先は、プライバシーポリシー・確認メールと同じ環境変数から表示する（未設定の間は出さない。/yado と同じ書き方）
  const operator = process.env.OPERATOR_NAME?.trim() || null;
  const contact = process.env.OPERATOR_CONTACT?.trim() || null;
  // LINE の友だち追加を LP に出しているとき（友だち追加 URL が設定されているとき）だけ、受け取りの案内に LINE を含める（Issue #302）
  const lineEnabled = isLineAddFriendEnabled();

  return (
    <main className="lp">
      <PageViewTracker />
      <ScrollTracker />

      {/* セクション1：ファーストビュー */}
      <header className="hero">
        <div className="hero-topbar">
          <span className="brand-logo">
            <span className="brand-mark" aria-hidden="true">
              ♨
            </span>
            おふろクエスト
          </span>
          <span className="dev-pill">開発中のアプリです・2027年春ごろ公開予定</span>
        </div>

        <div className="hero-layout">
          <div className="hero-stage">
            <NorenIntro />
            <div className="bath" role="img" aria-label="洗面台・露天風呂・風呂いす・脱衣かごの並ぶ温泉に、お湯わらしのみずはねがいるイメージ（開発中のコンセプト）">
              <FurnitureImage id="senmendai" decorative priority sizes="110px" style={{ left: "3%", top: "20%", width: "23%" }} />
              <FurnitureImage id="rotenburo" decorative priority sizes="220px" style={{ left: "25%", bottom: "4%", width: "50%" }} />
              <CharacterImage id="mizuhane" className="hero-pet" priority sizes="(min-width: 768px) 160px, 128px" />
              <FurnitureImage id="kago" decorative priority sizes="90px" style={{ left: "75%", top: "20%", width: "21%" }} />
              <FurnitureImage id="furoisu" decorative priority sizes="80px" style={{ left: "77%", top: "55%", width: "18%" }} />
            </div>
          </div>

          <div className="hero-copy">
            <h1 className="hero-title">
              <span className="nb">お風呂に入るのが、</span>
              <span className="nb">ちょっと楽しみになる。</span>
            </h1>
            <p className="hero-lead">
              <span className="nb">お風呂に入ってコインを集めよう。</span>{" "}
              <span className="nb">かわいいお湯わらしと、</span>
              <span className="nb">あなただけのお部屋を育てるゲーム。</span>
            </p>

            <a href="#rewards" className="hero-bonus" aria-label="事前登録特典：無料10連ガチャと限定お湯わらし あさひぎつね">
              <span className="hero-bonus-tag">事前登録特典</span>
              <span className="hero-bonus-item">
                <Image src={gacha} alt="" className="hero-bonus-thumb" priority sizes="44px" />
                <span>無料10連ガチャ</span>
              </span>
              <span className="hero-bonus-plus" aria-hidden="true">
                +
              </span>
              <span className="hero-bonus-item">
                <CharacterImage id="asahigitsune" className="hero-bonus-thumb" priority sizes="44px" />
                <span>
                  <small>限定お湯わらし</small>
                  <br />
                  あさひぎつね
                </span>
              </span>
            </a>

            <div className="hero-cta-wrap">
              <HeroCta>無料で事前登録する</HeroCta>
              <p className="hero-sub">メールアドレスで登録・基本プレイ無料予定</p>
            </div>
          </div>
        </div>
      </header>

      {/* セクション2：事前登録限定特典 */}
      <section className="lp-section rewards-section" id="rewards">
        <div className="section-head">
          <h2 className="section-title">事前登録の特典（予定）</h2>
          <p className="rewards-catch">事前登録で、両方プレゼント予定！</p>
        </div>

        <div className="rewards-grid">
          <article className="reward-card">
            <span className="reward-badge">特典 1</span>
            <div className="reward-art">
              <Image
                src={gacha}
                alt="無料10連ガチャの機械（開発中のコンセプト）"
                className="reward-img is-gacha"
                sizes="(min-width: 768px) 136px, 116px"
              />
            </div>
            <h3 className="reward-name">無料10連ガチャ</h3>
          </article>

          <article className="reward-card is-featured">
            <span className="reward-badge is-limited">特典 2・限定</span>
            <div className="reward-art">
              <CharacterImage id="asahigitsune" className="reward-img is-asahi" sizes="(min-width: 768px) 140px, 124px" />
            </div>
            <h3 className="reward-name">
              <span className="reward-sublabel">限定お湯わらし</span>
              「あさひぎつね」
            </h3>
          </article>
        </div>

        <p className="section-footnote">
          ※{BONUS_FREE_ITEM_NOTE}
          {bonusNotifyNote(lineEnabled)}
          {BONUS_EMAIL_STOP_NOTE}再登場は未定です。
        </p>
      </section>

      {/* セクション3：お風呂が楽しくなる3ステップ */}
      <section className="lp-section steps-section" id="steps">
        <div className="section-head">
          <h2 className="section-title">
            <span className="nb">お風呂が楽しくなる</span>
            <span className="nb">3ステップ</span>
          </h2>
        </div>

        <ol className="steps-grid">
          <li className="step-card">
            <div className="step-visual tone-warm" aria-hidden="true">
              <FurnitureImage id="kago" decorative className="step-img-main" sizes="76px" />
              <FurnitureImage id="furoisu" decorative className="step-img-sub" sizes="44px" />
            </div>
            <div className="step-body">
              <span className="step-num">STEP 1</span>
              <h3 className="step-title">お風呂に入る</h3>
              <p className="step-text">小さなクエストで入浴をサポート。</p>
            </div>
          </li>

          <li className="step-card">
            <div className="step-visual tone-yuzu" aria-hidden="true">
              <CharacterImage id="furopen" className="step-img-chara" sizes="84px" />
              <CoinIcon className="step-coin-badge" />
            </div>
            <div className="step-body">
              <span className="step-num">STEP 2</span>
              <h3 className="step-title">コインをGET</h3>
              <p className="step-text">入浴を記録して無料コインを集めよう。</p>
            </div>
          </li>

          <li className="step-card">
            <div className="step-visual tone-aqua" aria-hidden="true">
              <Image src={gacha} alt="" className="step-img-gacha" sizes="72px" />
              <CoinIcon className="step-coin-mini" />
            </div>
            <div className="step-body">
              <span className="step-num">STEP 3</span>
              <h3 className="step-title">お湯わらしを育てる</h3>
              <p className="step-text">ガチャで仲間やアイテムを集めよう。</p>
            </div>
          </li>
        </ol>
      </section>

      {/* セクション4：お湯わらしコレクション */}
      <section className="lp-section chara-section" id="characters">
        <div className="section-head">
          <h2 className="section-title">
            <span className="nb">個性豊かな</span>
            <span className="nb">お湯わらしたち</span>
          </h2>
          <p className="section-lead">お気に入りの仲間を見つけよう。</p>
        </div>

        <ul className="chara-grid">
          {COLLECTION_CHARACTERS.map((c) => (
            <li key={c.id} className={`chara-card ${c.tone}`}>
              <div className="chara-art">
                <CharacterImage
                  id={c.id}
                  className={`chara-img${c.clip ? ` ${c.clip}` : ""}`}
                  sizes="(min-width: 768px) 156px, 132px"
                />
              </div>
              <span className="chara-name">{c.name}</span>
            </li>
          ))}
        </ul>
      </section>

      {/* セクション5：マイホーム・着せ替え */}
      <section className="lp-section room-section" id="myhome">
        <div className="section-head">
          <h2 className="section-title">
            <span className="nb">自分だけの癒しの</span>
            <span className="nb">お部屋を作ろう</span>
          </h2>
          <p className="section-lead">家具を集めて、お気に入りのお湯わらしと暮らそう。</p>
        </div>

        <figure className="room">
          <div className="scene">
            <FurnitureImage id="marumado" decorative sizes="140px" style={{ left: "38%", top: "6%", width: "24%" }} />
            <FurnitureImage id="hanakazari" decorative sizes="64px" style={{ left: "72%", top: "8%", width: "11%" }} />
            <FurnitureImage id="bookshelf" decorative sizes="160px" style={{ left: "3%", bottom: "27%", width: "28%" }} />
            <FurnitureImage id="andon" decorative sizes="64px" style={{ left: "32%", bottom: "27%", width: "11%" }} />
            <FurnitureImage id="chabudai" decorative sizes="150px" style={{ left: "43%", top: "69%", width: "26%" }} />
            <FurnitureImage id="rattan-chair" decorative sizes="160px" style={{ left: "70%", top: "42%", width: "27%" }} />
            <CharacterImage id="yuzunyan" className="room-character" sizes="112px" />
          </div>
          <figcaption className="room-caption">2Dマイホームのイメージ（開発中のコンセプト・着せ替えも予定）</figcaption>
        </figure>

        <ul className="furniture-strip" aria-label="集められる家具の例">
          {FURNITURE_PICKUP.map((item) => (
            <li key={item.id} className="furniture-chip">
              <FurnitureImage id={item.id} className="furniture-chip-img" sizes="64px" />
              <span>{item.label}</span>
            </li>
          ))}
        </ul>
      </section>

      {/* セクション6：入浴の先延ばし対策 */}
      <section className="lp-section quest-section" id="quest">
        <div className="quest-card">
          <div className="quest-copy">
            <h2 className="section-title quest-title">
              <span className="nb">「あとで入ろう」を、</span>
              <span className="nb">小さなクエストに。</span>
            </h2>
            <p className="quest-lead">
              動画やSNSを見続けて、お風呂が後回しに。
              <br />
              そんな毎日の最初の一歩をサポートします。
            </p>
          </div>
          <div className="quest-visual" aria-hidden="true">
            <CharacterImage id="yuzukapi" className="quest-chara clip-left" sizes="136px" />
          </div>
        </div>
      </section>

      {/* セクション7：タオル撮影・プライバシー */}
      <section className="lp-section photo-section" id="photo">
        <div className="section-head">
          <h2 className="section-title">
            <span className="nb">タオル撮影と</span>
            <span className="nb">プライバシー配慮</span>
          </h2>
        </div>

        <ol className="photo-steps">
          <li className="photo-step-card">
            <span className="photo-timing">入浴前</span>
            <div className="photo-diagram" aria-hidden="true">
              <PhoneIcon className="photo-phone-icon" />
              <TowelIcon className="photo-towel-icon" />
            </div>
            <strong className="photo-action">タオルを撮影</strong>
          </li>
          <li className="photo-step-card">
            <span className="photo-timing is-after">入浴後</span>
            <div className="photo-diagram" aria-hidden="true">
              <PhoneIcon className="photo-phone-icon" />
              <TowelIcon className="photo-towel-icon" />
            </div>
            <strong className="photo-action">タオルを撮影</strong>
          </li>
        </ol>

        <p className="privacy-highlight">身体や人物の撮影は不要です。</p>

        <p className="privacy-summary">
          <strong>事前登録に写真は不要</strong>です。アプリでは端末内で画像を判定し、外部AIに送らない設計を方針としています。
        </p>

        <p className="caution">※開発中のため仕様は変更になる場合があり、撮影による判定は入浴したことを証明するものではありません。</p>
      </section>

      {/* セクション8：事前登録フォーム */}
      <section className="lp-section signup-section" id="signup">
        <div className="section-head">
          <h2 className="section-title">
            <span className="nb">無料事前登録で</span>
            <span className="nb">特典をプレゼント予定！</span>
          </h2>
        </div>

        <div className="signup-bonus-bar">
          <div className="signup-bonus-thumbs" aria-hidden="true">
            <Image src={gacha} alt="" className="signup-bonus-img" sizes="44px" />
            <CharacterImage id="asahigitsune" className="signup-bonus-img" sizes="44px" />
          </div>
          <p className="signup-bonus-text">
            <strong>無料10連ガチャ</strong> ＋ <strong>限定「あさひぎつね」</strong>プレゼント予定
          </p>
        </div>
        <p className="section-footnote">
          ※{BONUS_FREE_ITEM_NOTE}
          特典の内容は変更する場合があります。{BONUS_EMAIL_STOP_NOTE}
        </p>

        <p className="signup-condition">{REWARD_LP_LINE}</p>
        <TrackedSignupForm />
      </section>

      {/* セクション9：よくある質問 */}
      <section className="lp-section faq-section" id="faq">
        <div className="section-head">
          <h2 className="section-title">よくある質問</h2>
        </div>
        <div className="faq-accordion">
          {FAQ.map((item) => (
            <details key={item.q} className="faq-item">
              <summary className="faq-q">{item.q}</summary>
              <div className="faq-a">
                <p>{item.a}</p>
              </div>
            </details>
          ))}
        </div>
      </section>

      <footer className="footer">
        <p>画像はすべて開発中のコンセプトイメージです。内容は変更になる場合があります。</p>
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

      <StickyCta />
    </main>
  );
}
