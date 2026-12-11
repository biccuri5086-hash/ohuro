#!/usr/bin/env node
// 広告動画の声（ナレーション）を ElevenLabs で作り、marketing/ads/voice/ に保存する（Issue #91・D-027）。
// ads.config.mjs の narration（台本）と VOICE（モデル・声）から作る。ElevenLabs の利用枠（文字数）を使うので、
// 台本や声を変えたときだけ実行する。`npm run ads:render` は保存した声を使い、API を呼ばない。
//
// 使い方:
//   npm run ads:voice                 # 声を作り直し、文字起こしで読みを確かめる
//   npm run ads:voice -- --check-only # 保存済みの声を文字起こしで確かめるだけ（作り直さない・manifest も書かない）
//   npm run ads:voice -- --keep-files # 保存済みの声（手で差し替えたものを含む）をそのまま使い、確かめて manifest を書く
//   npm run ads:voice -- --changed-only # 台本が manifest と違う場面だけ作り直し、ほかは保存済みの声をそのまま使う（利用枠の節約。Issue #101）
// 同じ設定でも、作るたびに声は少し変わる。読み間違えた場面だけ、聴いて選んだ声に差し替えるときは --keep-files を使う。
// API キー: 環境変数 ELEVENLABS_API_KEY。キーはログに出さない。
//   キーを注入するプロキシ経由で動かすときは、NODE_USE_ENV_PROXY=1 を付け（Node.js の fetch をプロキシに通す）、キーは設定しない。
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ADS, VOICE } from "./ads.config.mjs";
import { VOICE_DIR, VOICE_MANIFEST as MANIFEST, sameVoiceSettings, voiceFile } from "./voice-files.mjs";

const API = "https://api.elevenlabs.io/v1";
const checkOnly = process.argv.includes("--check-only");
const keepFiles = process.argv.includes("--keep-files");
const changedOnly = process.argv.includes("--changed-only");

function headers(extra = {}) {
  const h = { ...extra };
  if (process.env.ELEVENLABS_API_KEY) h["xi-api-key"] = process.env.ELEVENLABS_API_KEY;
  return h;
}

async function failed(res, what) {
  const body = (await res.text()).slice(0, 300);
  const hint = res.status === 401 ? "（API キーを環境変数 ELEVENLABS_API_KEY に設定してください）" : "";
  return new Error(`${what} に失敗しました: HTTP ${res.status}${hint} ${body}`);
}

async function tts(text) {
  const res = await fetch(`${API}/text-to-speech/${VOICE.voiceId}?output_format=mp3_44100_128`, {
    method: "POST",
    headers: headers({ "Content-Type": "application/json" }),
    body: JSON.stringify({ text, model_id: VOICE.model, language_code: VOICE.languageCode, voice_settings: VOICE.settings, seed: VOICE.seed }),
  });
  if (!res.ok) throw await failed(res, "読み上げ");
  return Buffer.from(await res.arrayBuffer());
}

async function transcribe(buf) {
  const form = new FormData();
  form.append("model_id", "scribe_v1");
  form.append("language_code", "jpn");
  form.append("tag_audio_events", "false");
  form.append("file", new Blob([buf], { type: "audio/mpeg" }), "voice.mp3");
  const res = await fetch(`${API}/speech-to-text`, { method: "POST", headers: headers(), body: form });
  if (!res.ok) throw await failed(res, "文字起こし");
  return (await res.json()).text;
}

async function main() {
  const files = [];
  let saved = [];
  if (changedOnly) {
    const manifest = JSON.parse(readFileSync(MANIFEST, "utf8"));
    // 声の設定が変わっていたら、台本が同じ場面の声も使い回せない（新旧の声が混ざる）。全部の作り直しを求めて止まる
    if (!sameVoiceSettings(manifest, VOICE)) {
      throw new Error("声の設定（モデル・声・設定値）が保存済みの声と違うため、--changed-only は使えません。npm run ads:voice で全部作り直してください");
    }
    saved = manifest.files;
  }
  const unchanged = (adId, i, text) => saved.some((f) => f.ad === adId && f.scene === i + 1 && f.text === text);
  for (const ad of ADS) {
    mkdirSync(join(VOICE_DIR, ad.id), { recursive: true });
    for (const [i, scene] of ad.scenes.entries()) {
      const rel = voiceFile(ad.id, i);
      const path = join(VOICE_DIR, rel);
      let buf;
      if (checkOnly || keepFiles || (changedOnly && unchanged(ad.id, i, scene.narration))) {
        buf = readFileSync(path);
      } else {
        buf = await tts(scene.narration);
        writeFileSync(path, buf);
      }
      const heard = await transcribe(buf);
      console.log(`${ad.id} 場面${i + 1}: 台本「${scene.narration}」/ 文字起こし「${heard}」`);
      files.push({ ad: ad.id, scene: i + 1, text: scene.narration, file: rel, sha256: createHash("sha256").update(buf).digest("hex") });
    }
  }
  if (!checkOnly) {
    const manifest = {
      note: "自動生成（npm run ads:voice）。台本は scripts/ads/ads.config.mjs の narration。手で編集しない",
      provider: VOICE.provider,
      model: VOICE.model,
      voiceId: VOICE.voiceId,
      voiceName: VOICE.voiceName,
      languageCode: VOICE.languageCode,
      settings: VOICE.settings,
      seed: VOICE.seed,
      generatedAt: new Date().toISOString().slice(0, 10),
      files,
    };
    writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(`wrote ${MANIFEST}`);
  }
  console.log("文字起こしは読み（どの言葉に聞こえるか）の確認です。イントネーションは聴いて確かめてください");
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
