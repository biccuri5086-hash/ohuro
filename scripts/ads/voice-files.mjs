// 広告動画の声のファイルの置き場所（Issue #91）。generate-voice.mjs が書き、render-ads.mjs とテストが読む。
// marketing/ads/<id>/ は render-ads.mjs が毎回作り直すので、声はその外（marketing/ads/voice/）に置く。
import { join } from "node:path";

export const VOICE_DIR = join(process.cwd(), "marketing", "ads", "voice");
export const VOICE_MANIFEST = join(VOICE_DIR, "manifest.json");

/** manifest に書く相対パス（marketing/ads/voice/ から） */
export const voiceFile = (adId, sceneIndex) => `${adId}/scene-${sceneIndex + 1}.mp3`;

/** 声の作り方（ElevenLabs のモデル・声・設定）。manifest と VOICE の両方から取り出して比べる */
const VOICE_KEYS = ["provider", "model", "voiceId", "voiceName", "languageCode", "settings", "seed"];

/**
 * 保存済みの声（manifest）が、いまの声の設定（VOICE）と同じ作り方で作られたか（Issue #101・Codex の指摘）。
 * 違うときに一部の場面だけ作り直すと、新旧の声が混ざるうえ、manifest には新しい設定で作ったと記録されてしまう
 */
export function sameVoiceSettings(manifest, voice) {
  return VOICE_KEYS.every((k) => JSON.stringify(manifest?.[k]) === JSON.stringify(voice[k]));
}
