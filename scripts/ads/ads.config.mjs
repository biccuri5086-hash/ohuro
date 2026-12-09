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
// - music は BGM の雰囲気（scripts/ads/synth-audio.mjs）。bright: 最初から明るい、night-to-bright: 夜の場面は静かに始まり 3 場面目から明るい

// LP の公開 URL（所有者が 2026-11-24 に購入したドメイン。DECISIONS.md D-014）
export const LP_URL = "https://ohuro-quest.com/";

const utm = (content) => ({
  utm_source: "instagram",
  utm_medium: "paid_social",
  utm_campaign: "gate0",
  utm_content: content,
});

export const ADS = [
  {
    id: "ad_a_v1",
    name: "広告A：ゲーム訴求",
    purpose: "ペット育成・無料ガチャへの興味を検証する",
    utm: utm("ad_a_v1"),
    headline: "お風呂でコインが貯まるアプリ（開発中）",
    primaryText:
      "お風呂に入るとコインが貯まる。無料ガチャでペットや家具を集めよう。\nおふろクエストは開発中のアプリです。公開日は未定。無料の事前登録で、リリース情報をお届けします。\n※画像はすべて開発中のコンセプトイメージです。",
    cta: "登録する",
    ctaNote: "Meta 広告の CTA ボタンは「登録する（Sign up）」を想定。実際の選択肢は配信時に確認",
    music: "bright",
    scenes: [
      { art: "pet-coins", lines: ["お風呂に入ると", "コインが貯まる。"], narration: "お風呂に入ると、コインがたまる。" },
      { art: "gacha", lines: ["貯めたコインで", "無料ガチャ。"], narration: "貯めたコインで、無料ガチャ。" },
      { art: "collection", lines: ["ペットや家具を", "集めよう。"], narration: "ペットや家具を、集めよう。" },
      { art: "room", lines: ["自分だけの", "2Dマイホーム。"], narration: "自分だけの、マイホーム。" },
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

/** 広告から LP への URL（UTM 付き）。LP の URL を変えたら `npm run ads:render` で作り直す */
export function landingUrl(ad, base = LP_URL) {
  const q = new URLSearchParams(ad.utm).toString();
  return `${base}?${q}`;
}

// sceneSeconds は 1 場面の最短の長さ（声が長い場面は、声に合わせて延ばす。timing.mjs）
export const VIDEO = { width: 1080, height: 1920, sceneSeconds: 2.2, fadeSeconds: 0.3, fps: 30 };

// 出力する画面の比率（Issue #102）。portrait = 9:16（Instagram のリール・ストーリーズ）、landscape = 16:9（Meta の 16:9 を求める配置）。
// 音声と場面の長さはすべての比率で同じ。ファイル名は upload/video_<id>.mp4・upload/thumbnail_<id>.png
export const FORMATS = [
  { id: "1080x1920", label: "9:16", layout: "portrait", width: VIDEO.width, height: VIDEO.height },
  { id: "1920x1080", label: "16:9", layout: "landscape", width: 1920, height: 1080 },
];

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
