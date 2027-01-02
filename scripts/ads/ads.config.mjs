// 広告素材 A/B の唯一の定義（Issue #15）。文言・UTM・シーン構成はここだけを編集し、
// `npm run ads:render` で掲載用データ（marketing/ads/<id>/upload）と確認用画像（preview）を作り直す。
//
// 表現ルール（GAME_DESIGN.md / AGENTS.md / docs/legal/GATE0_LEGAL_CHECKLIST.md）:
// - 全シーンに「開発中」「コンセプトイメージ」を表示する。ストア公開済み・完成品に見せない
// - 受け手の状態・属性を決めつけない（「あなたは〜」を使わない）。医学的効果・効果の実証を示唆しない
// - 報酬を誇張しない。存在しないレビュー・評価・利用者数を載せない
//
// 音声（Issue #91・DECISIONS.md D-027）:
// - narration は声で読ませる文（台本）。画面の文字とほぼ同じにする。ElevenLabs が漢字を読み間違えた語だけ
//   ひらがなにする（貯まる→たまる、受付中→うけつけちゅう、先延ばし→さきのばし、一歩→いっぽ）。全部ひらがなにすると
//   イントネーションが不自然になるので、それ以外は漢字のまま
// - 台本を変えたら `npm run ads:voice` で声を作り直す（ElevenLabs の利用枠を使う）。`npm run ads:render` は保存済みの声を使う
// - 事前登録特典（Issue #150）: v2 は「無料の 10 連ガチャ」と「事前登録限定のお湯わらし あさひぎつね」の特典を示す。
//   特典は「プレゼント予定」と書く（公開日未定・内容は変更の可能性あり）。「必ずもらえる」と受け取れる書き方をしない。
//   場面の note は文字の下に小さく出す注記、foot は最後の場面の下の注記（音声では読まない）
// - music は BGM の雰囲気（scripts/ads/synth-audio.mjs）。bright: 最初から明るい、night-to-bright: 夜の場面は静かに始まり 3 場面目から明るい。
//   bright-bonus・night-to-bright-bonus は、特典入りの v2 用（場面の内容に合わせて効果音の位置を変えた）

// LP の公開 URL（所有者が 2026-11-24 に購入したドメイン。DECISIONS.md D-014）
export const LP_URL = "https://ohuro-quest.com/";

// {{...}} は Meta の動的パラメータ（配信時に Meta が値に置き換える。Issue #282。値の一覧は marketing/ads/README.md）。
// utm_content は広告名に連動させず、固定の広告 ID にする（{{ad.name}} は最初に公開したときの名前のままになるため）
const utm = (content) => ({
  utm_source: "{{site_source_name}}",
  utm_medium: "paid_social",
  utm_campaign: "gate0",
  utm_content: content,
  utm_term: "{{placement}}",
});

export const ADS = [
  {
    id: "ad_a_v1",
    name: "広告A：ゲーム訴求",
    purpose: "入浴とペットの成長を結び付けた打ち出しへの関心を検証する（Issue #101 の案 1）",
    utm: utm("ad_a_v1"),
    headline: "お風呂に入るとペットが育つアプリ（開発中）",
    primaryText:
      "お風呂に入るたびに、ペットがすこしずつ育っていく。お風呂でたまるコインで、衣装や家具もそろえられます。\nおふろクエストは開発中のアプリです。公開日は未定。無料の事前登録で、リリース情報をお届けします。\n※画像はすべて開発中のコンセプトイメージです。",
    cta: "登録する",
    ctaNote: "Meta 広告の CTA ボタンは「登録する（Sign up）」を想定。実際の選択肢は配信時に確認",
    music: "bright",
    scenes: [
      { art: "pet", lines: ["お風呂に入ると", "ペットが育つ。"], narration: "お風呂に入ると、ペットが育つ。" },
      { art: "grow", lines: ["入るたびに", "すこしずつ成長。"], narration: "入るたびに、すこしずつ成長。" },
      { art: "collection", lines: ["お風呂で", "コインもたまる。", "衣装や家具と交換。"], narration: "お風呂でコインもたまる。衣装や家具と交換。" },
      { art: "room", lines: ["家具をかざって", "自分だけのお部屋に。"], narration: "家具をかざって、自分だけのお部屋に。" },
      { art: "cta", lines: ["おふろクエスト"], sub: "無料で事前登録受付中・公開日未定", narration: "おふろクエスト。事前登録、うけつけちゅう。" },
    ],
  },
  {
    id: "ad_b_v1",
    name: "広告B：課題解決訴求",
    purpose: "入浴の先延ばしを変えたいという関心を検証する",
    utm: utm("ad_b_v1"),
    headline: "お風呂の先延ばしをゲームで変えたい。新アプリ開発中",
    primaryText:
      "スマホを見ていたら、もう深夜。お風呂の先延ばしをゲームで変えることを目指して、新しいアプリを開発中です。\nお風呂までの行動を小さなクエストにして、最初の一歩を後押しできるアプリを目指しています。公開日は未定。無料の事前登録で、リリース情報をお届けします。\n※画像はすべて開発中のコンセプトイメージです。",
    cta: "登録する",
    ctaNote: "Meta 広告の CTA ボタンは「登録する（Sign up）」を想定。実際の選択肢は配信時に確認",
    music: "night-to-bright",
    scenes: [
      { art: "phone-night", lines: ["スマホを見ていたら、"], narration: "スマホを見ていたら、" },
      { art: "moon", lines: ["もう深夜。"], narration: "もう深夜。" },
      { art: "quest", lines: ["お風呂の先延ばしを、", "ゲームで変えたい。"], narration: "お風呂のさきのばしを、ゲームで変えたい。" },
      { art: "pet-coins", lines: ["小さなクエストで、", "最初の一歩を。"], narration: "小さなクエストで、最初のいっぽを。" },
      { art: "cta", lines: ["おふろクエスト"], sub: "無料で事前登録受付中・公開日未定", narration: "おふろクエスト。事前登録、うけつけちゅう。" },
    ],
  },
];

// 事前登録特典入りの新版（Issue #150）。v1 は配信中の記録として残し、v2 は別の utm_content で集計を分ける
const BONUS_NOTE = "公開後に配布予定。再登場は未定。内容は変更する場合があります";
const CTA_FOOT = "配信停止・登録削除後は対象外。受け取り方は公開時にお知らせします";
const BONUS_TEXT =
  "【事前登録の特典（予定）】公開後に、無料の10連ガチャと、事前登録した方限定のお湯わらし「あさひぎつね」をプレゼントする予定です。特典の内容・受け取りの条件・方法は公開時にお知らせします。配信停止・登録データの削除をした方は受け取れません。再登場は未定です。変更になる場合があります。";

export const ADS_V2 = [
  {
    id: "ad_a_v2",
    name: "広告A2：ゲーム訴求＋事前登録特典",
    purpose: "広告 A（ad_a_v1）に事前登録特典（無料 10 連ガチャ・限定お湯わらし あさひぎつね）を加えた版。特典が登録に与える影響を v1 と分けて見る（Issue #150）",
    bonus: true,
    utm: utm("ad_a_v2"),
    headline: "事前登録で限定お湯わらしをプレゼント予定（開発中）",
    primaryText:
      `お風呂に入るたびに、ペットがすこしずつ育っていく。\n${BONUS_TEXT}\nおふろクエストは開発中のアプリです。公開日は未定。無料の事前登録で、リリース情報をお届けします。\n※画像はすべて開発中のコンセプトイメージです。`,
    cta: "登録する",
    ctaNote: "Meta 広告の CTA ボタンは「登録する（Sign up）」を想定。実際の選択肢は配信時に確認",
    music: "bright-bonus",
    scenes: [
      { art: "pet", lines: ["お風呂に入ると", "ペットが育つ。"], narration: "お風呂に入ると、ペットが育つ。" },
      { art: "grow", lines: ["入るたびに", "すこしずつ成長。"], narration: "入るたびに、すこしずつ成長。" },
      { art: "collection", lines: ["お風呂で", "コインもたまる。", "衣装や家具と交換。"], narration: "お風呂でコインもたまる。衣装や家具と交換。" },
      { art: "room", lines: ["家具をかざって", "自分だけのお部屋に。"], narration: "家具をかざって、自分だけのお部屋に。" },
      { art: "bonus", lines: ["事前登録で", "限定お湯わらしと", "無料の10連ガチャも", "プレゼント予定"], note: BONUS_NOTE, narration: "事前登録で、限定お湯わらしと、無料の10連ガチャも、プレゼント予定。" },
      { art: "cta-bonus", lines: ["おふろクエスト"], sub: "無料で事前登録受付中・公開日未定", foot: CTA_FOOT, narration: "おふろクエスト。事前登録、うけつけちゅう。" },
    ],
  },
  {
    id: "ad_b_v2",
    name: "広告B2：課題解決訴求＋事前登録特典",
    purpose: "広告 B（ad_b_v1）に事前登録特典（無料 10 連ガチャ・限定お湯わらし あさひぎつね）を加えた版。特典が登録に与える影響を v1 と分けて見る（Issue #150）",
    bonus: true,
    utm: utm("ad_b_v2"),
    headline: "お風呂の先延ばしをゲームで変えたい。事前登録で特典を予定",
    primaryText:
      `スマホを見ていたら、もう深夜。お風呂の先延ばしをゲームで変えることを目指して、新しいアプリを開発中です。\n${BONUS_TEXT}\n公開日は未定。無料の事前登録で、リリース情報をお届けします。\n※画像はすべて開発中のコンセプトイメージです。`,
    cta: "登録する",
    ctaNote: "Meta 広告の CTA ボタンは「登録する（Sign up）」を想定。実際の選択肢は配信時に確認",
    music: "night-to-bright-bonus",
    scenes: [
      { art: "phone-night", lines: ["スマホを見ていたら、"], narration: "スマホを見ていたら、" },
      { art: "moon", lines: ["もう深夜。"], narration: "もう深夜。" },
      { art: "quest", lines: ["お風呂の先延ばしを、", "ゲームで変えたい。"], narration: "お風呂のさきのばしを、ゲームで変えたい。" },
      { art: "bonus", lines: ["事前登録で", "限定お湯わらしと", "無料の10連ガチャも", "プレゼント予定"], note: BONUS_NOTE, narration: "事前登録で、限定お湯わらしと、無料の10連ガチャも、プレゼント予定。" },
      { art: "cta-bonus", lines: ["おふろクエスト"], sub: "無料で事前登録受付中・公開日未定", foot: CTA_FOOT, narration: "おふろクエスト。事前登録、うけつけちゅう。" },
    ],
  },
];

ADS.push(...ADS_V2);

/** 広告から LP への URL（UTM 付き）。LP の URL を変えたら `npm run ads:render` で作り直す */
export function landingUrl(ad, base = LP_URL) {
  // URLSearchParams は波かっこを %7B%7D にする。Meta が置き換えられるよう、動的パラメータの波かっこだけ元に戻す
  const q = new URLSearchParams(ad.utm).toString().replace(/%7B%7B([a-z_.]+)%7D%7D/g, "{{$1}}");
  return `${base}?${q}`;
}

// sceneSeconds は 1 場面の最短の長さ（声が長い場面は、声に合わせて延ばす。timing.mjs）
export const VIDEO = { width: 1080, height: 1920, sceneSeconds: 2.2, fadeSeconds: 0.3, fps: 30 };

// 出力する比率（Issue #99・#102）。場面・文言・声・長さは共通で、配置（px）だけを比率ごとに変える。
// 9:16 はリール・ストーリーズ用（Reels の操作ボタンと重ならないよう上下を空ける）、4:5 はフィード用、
// 16:9 は横長を求める配置用（side: true = 左に絵・右に文字の横並び。それ以外は上から表示・絵・文字の縦並び）
export const FORMATS = [
  {
    id: "9x16", width: VIDEO.width, height: VIDEO.height, placement: "リール・ストーリーズ",
    layout: { badgeTop: 250, artTop: 380, artWidth: 760, artHeight: 620, textTop: 1040, footTop: 1460 },
  },
  {
    id: "4x5", width: 1080, height: 1350, placement: "フィード（Facebook・Instagram）",
    layout: { badgeTop: 84, artTop: 180, artWidth: 730, artHeight: 600, textTop: 812, footTop: 1246 },
  },
  {
    id: "16x9", width: 1920, height: 1080, placement: "横長の配置（16:9 を求める配置）",
    layout: { side: true, badgeTop: 80, artTop: 230, artLeft: 120, artWidth: 760, artHeight: 620, textLeft: 940, textRight: 90, textTop: 170, textBottom: 150, lineSize: 80, footBottom: 70 },
  },
];
export const videoFile = (f) => `video_${f.width}x${f.height}.mp4`;
export const thumbnailFile = (f) => `thumbnail_${f.width}x${f.height}.png`;

// 声（ElevenLabs）と音声の仕上げ。所有者が 2026-12-04 に試作を聴いて決定（D-027）
export const VOICE = {
  provider: "ElevenLabs",
  model: "eleven_v4",
  voiceId: "fUjY9K2nAIwlALOwSiwc",
  voiceName: "Yui - Warm, Clear and Natural",
  languageCode: "ja",
  settings: { stability: 0.5, similarity_boost: 0.75 },
  seed: 7,
};

export const AUDIO = {
  leadSeconds: 0.3, // 場面が始まってから声が始まるまで
  gapSeconds: 0.35, // 声が終わってから次の場面まで
  tailSeconds: 1.0, // 最後の声の後の余韻
  loudnessLufs: -16, // 平均の音量の目標
  truePeakDb: -1.5, // 最大の音量の上限
  sampleRate: 48000,
};
