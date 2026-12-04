// 広告動画の声のファイルの置き場所（Issue #91）。generate-voice.mjs が書き、render-ads.mjs とテストが読む。
// marketing/ads/<id>/ は render-ads.mjs が毎回作り直すので、声はその外（marketing/ads/voice/）に置く。
import { join } from "node:path";

export const VOICE_DIR = join(process.cwd(), "marketing", "ads", "voice");
export const VOICE_MANIFEST = join(VOICE_DIR, "manifest.json");

/** manifest に書く相対パス（marketing/ads/voice/ から） */
export const voiceFile = (adId, sceneIndex) => `${adId}/scene-${sceneIndex + 1}.mp3`;
