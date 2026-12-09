#!/usr/bin/env node
// 広告素材の生成（Issue #15・#91・#102）。ads.config.mjs を元に、シーン画像 → 動画（9:16 と 16:9。MP4・BGM と効果音と声つき）・サムネイル・確認用の一覧画像を作る。
// 必要なもの: Playwright（Chromium）、ffmpeg、日本語フォント（IPAGothic）。CI では実行しない（生成物をコミットする）。
// 音声: BGM・効果音は synth-audio.mjs で合成した自作の音。声は marketing/ads/voice/ に保存した ElevenLabs の声（npm run ads:voice で作る）。
// 場面の長さは声の長さに合わせて決める（timing.mjs）。この処理は API を呼ばない。
// 使用素材: キャラクターは画像生成 AI のコンセプト画像（src/assets/characters/*.webp、台帳 art/characters.json、D-015）、
// それ以外は本スクリプト内のオリジナル SVG。フォントは IPA ゴシック（art/ASSETS.json に記録）。
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { ADS, AUDIO, FORMATS, landingUrl, VIDEO, VOICE } from "./ads.config.mjs";
import { synthesizeMusic, toWav } from "./synth-audio.mjs";
import { sceneTiming } from "./timing.mjs";
import { VOICE_DIR, VOICE_MANIFEST, voiceFile } from "./voice-files.mjs";

const require = createRequire(import.meta.url);
const OUT = join(process.cwd(), "marketing", "ads");
const L = "#5b3f33";

// キャラクターの画像（Issue #54）。SVG の場面の中に data URI で埋め込む（外部の読み込みをしない）
function character(id, x, y, size, extra = "") {
  const b64 = readFileSync(join(process.cwd(), "src", "assets", "characters", `${id}.webp`)).toString("base64");
  return `<image href="data:image/webp;base64,${b64}" x="${x}" y="${y}" width="${size}" height="${size}"${extra}/>`;
}

// 家具の画像（Issue #66・#101。台帳 art/furniture.json、D-015・D-018）。幅を指定し、高さは画像の縦横比から決める
function webpSize(buf) {
  const kind = buf.toString("ascii", 12, 16);
  if (kind === "VP8X") return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
  if (kind === "VP8L") {
    const b = buf.readUInt32LE(21);
    return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 };
  }
  if (kind === "VP8 ") return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
  throw new Error(`WebP の形式を読めません: ${kind}`);
}
function furniture(id, x, y, width) {
  const buf = readFileSync(join(process.cwd(), "src", "assets", "furniture", `${id}.webp`));
  const { w, h } = webpSize(buf);
  const height = Math.round((width * h) / w);
  return `<image href="data:image/webp;base64,${buf.toString("base64")}" x="${x}" y="${y}" width="${width}" height="${height}"/>`;
}

const coin = (x, y, r = 34) => `<g transform="translate(${x} ${y})"><circle r="${r}" fill="#ffd35c" stroke="${L}" stroke-width="6"/><circle r="${r * 0.62}" fill="none" stroke="#e3a92a" stroke-width="5"/><circle cx="${-r * 0.25}" cy="${-r * 0.2}" r="${r * 0.14}" fill="#fff"/></g>`;

const ART = {
  "pet-coins": `<svg viewBox="0 0 600 520">${character("furopen", 100, 10, 400)}${coin(110, 380)}${coin(500, 360)}${coin(470, 120, 28)}${coin(130, 150, 26)}</svg>`,
  gacha: `<svg viewBox="0 0 600 560">
    <rect x="150" y="250" width="300" height="260" rx="28" fill="#f39c8b" stroke="${L}" stroke-width="8"/>
    <circle cx="300" cy="200" r="150" fill="#e8f5fb" stroke="${L}" stroke-width="8"/>
    <circle cx="240" cy="180" r="34" fill="#ffd35c" stroke="${L}" stroke-width="5"/><circle cx="330" cy="150" r="34" fill="#8cc7a0" stroke="${L}" stroke-width="5"/>
    <circle cx="350" cy="240" r="34" fill="#b9a6f0" stroke="${L}" stroke-width="5"/><circle cx="260" cy="260" r="30" fill="#f7b267" stroke="${L}" stroke-width="5"/>
    <circle cx="300" cy="380" r="44" fill="#fff4e4" stroke="${L}" stroke-width="7"/><rect x="292" y="345" width="16" height="70" rx="8" fill="${L}"/>
    <rect x="250" y="450" width="100" height="40" rx="10" fill="#fff4e4" stroke="${L}" stroke-width="6"/>
    ${coin(500, 430, 40)}</svg>`,
  // ペットと家具を集める場面: LP と同じ家具の画像を並べる
  collection: `<svg viewBox="0 0 600 520">
    <ellipse cx="300" cy="470" rx="270" ry="26" fill="#bfe0c8" stroke="${L}" stroke-width="5"/>
    ${furniture("hanakazari", 470, 40, 105)}
    ${furniture("andon", 345, 120, 115)}
    ${furniture("rattan-chair", 395, 255, 200)}
    ${character("mizuhane", 0, 120, 340)}</svg>`,
  // 自分だけの部屋の場面: LP の部屋の絵（src/app/page.tsx）と同じ家具の組み合わせ
  room: `<svg viewBox="0 0 640 400">
    <rect x="4" y="4" width="632" height="392" rx="26" fill="#fff4e4" stroke="${L}" stroke-width="8"/>
    <rect x="8" y="290" width="624" height="102" rx="20" fill="#e8c39a"/><path d="M8 290h624" stroke="${L}" stroke-width="6"/>
    ${furniture("marumado", 255, 26, 130)}
    ${furniture("hanakazari", 470, 40, 62)}
    ${furniture("bookshelf", 24, 120, 170)}
    ${furniture("andon", 196, 196, 66)}
    ${furniture("chabudai", 262, 268, 160)}
    ${furniture("rattan-chair", 446, 176, 165)}
    ${character("yuzunyan", 330, 178, 140)}</svg>`,
  "phone-night": `<svg viewBox="0 0 600 600">
    <rect x="170" y="40" width="260" height="500" rx="40" fill="#2e3a59" stroke="${L}" stroke-width="10"/>
    <rect x="195" y="90" width="210" height="370" rx="14" fill="#cfe9f7"/>
    <path d="M270 220l90 55-90 55z" fill="#f39c8b"/>
    <rect x="215" y="400" width="170" height="14" rx="7" fill="#9fb3c8"/><rect x="215" y="400" width="120" height="14" rx="7" fill="#2b7bb9"/>
    <circle cx="300" cy="500" r="16" fill="#9fb3c8"/></svg>`,
  moon: `<svg viewBox="0 0 600 560">
    <rect x="40" y="40" width="520" height="480" rx="40" fill="#2e3a59" stroke="${L}" stroke-width="8"/>
    <path d="M360 140a120 120 0 1 0 80 200 100 100 0 1 1-80-200z" fill="#ffd35c" stroke="${L}" stroke-width="6"/>
    <circle cx="150" cy="140" r="8" fill="#fff"/><circle cx="210" cy="250" r="6" fill="#fff"/><circle cx="480" cy="120" r="7" fill="#fff"/><circle cx="120" cy="380" r="6" fill="#fff"/>
    ${character("kuragera", 60, 270, 240, ' opacity="0.95"')}</svg>`,
  quest: `<svg viewBox="0 0 600 560">
    <rect x="60" y="40" width="480" height="480" rx="32" fill="#fff" stroke="${L}" stroke-width="8"/>
    <rect x="60" y="40" width="480" height="90" rx="32" fill="#2b7bb9"/><rect x="60" y="100" width="480" height="30" fill="#2b7bb9"/>
    ${[0, 1, 2]
      .map(
        (i) => `<rect x="110" y="${180 + i * 110}" width="56" height="56" rx="12" fill="${i === 0 ? "#8cc7a0" : "#fff"}" stroke="${L}" stroke-width="6"/>
    ${i === 0 ? `<path d="M122 ${208 + i * 110}l14 14 22-26" stroke="#fff" stroke-width="9" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` : ""}
    <rect x="196" y="${192 + i * 110}" width="${[260, 220, 180][i]}" height="32" rx="16" fill="#f1e4d6"/>`,
      )
      .join("")}</svg>`,
  cta: `<svg viewBox="0 0 600 480">${character("yuzukapi", 20, 20, 300)}${character("mizuhane", 280, 0, 310)}</svg>`,
};

// 場面の HTML。portrait（9:16）は上から「表示・絵・文字」、landscape（16:9）は左に絵・右に文字
const LAYOUT_CSS = {
  portrait: `
  .badge { top: 250px; left: 50%; transform: translateX(-50%); }
  .art { top: 380px; left: 50%; transform: translateX(-50%); width: 760px; height: 620px; }
  .text { top: 1040px; left: 80px; right: 80px; }
  .foot { top: 1460px; left: 80px; right: 80px; }`,
  landscape: `
  .badge { top: 80px; left: 50%; transform: translateX(-50%); }
  .art { top: 230px; left: 120px; width: 760px; height: 620px; }
  .text { top: 170px; bottom: 150px; left: 940px; right: 90px; display: flex; flex-direction: column; justify-content: center; }
  .line { font-size: var(--line-size-landscape) !important; }
  .foot { bottom: 70px; left: 80px; right: 80px; }`,
};

function sceneHtml(scene, format) {
  const isCta = scene.art === "cta";
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; }
  html, body { width: ${format.width}px; height: ${format.height}px; }
  body { background: #fdf6ec; font-family: "IPAGothic", "IPAPGothic", sans-serif; color: #3b2a22; position: relative; overflow: hidden; --line-size-landscape: ${isCta ? 104 : 80}px; }
  .frame { position: absolute; inset: 36px; border: 10px solid ${L}; border-radius: 48px; background: ${isCta ? "#fff4e4" : "#fdf6ec"}; }
  .badge { position: absolute; white-space: nowrap; padding: 14px 34px; border: 6px solid ${L}; border-radius: 999px; background: #ffe7c7; font-size: 40px; font-weight: bold; }
  .art { position: absolute; display: flex; align-items: center; justify-content: center; }
  .art svg { width: 100%; height: 100%; }
  .text { position: absolute; text-align: center; }
  .line { font-size: ${isCta ? 104 : 88}px; font-weight: bold; line-height: 1.3; white-space: nowrap; }
  .sub { margin-top: 32px; font-size: 46px; font-weight: bold; }
  .cta-button { margin: 40px auto 0; width: 760px; padding: 30px 0; border: 8px solid ${L}; border-radius: 28px; background: #2b7bb9; color: #fff; font-size: 56px; font-weight: bold; box-shadow: 0 10px 0 #1d5a88; }
  .foot { position: absolute; text-align: center; font-size: 34px; color: #6a5448; }
  ${LAYOUT_CSS[format.layout]}
  </style></head><body>
  <div class="frame"></div>
  <div class="badge">開発中のアプリ・コンセプトイメージ</div>
  <div class="art">${ART[scene.art]}</div>
  <div class="text">${scene.lines.map((l) => `<div class="line">${l}</div>`).join("")}
  ${scene.sub ? `<div class="sub">${scene.sub}</div>` : ""}
  ${isCta ? `<div class="cta-button">無料で事前登録</div>` : ""}</div>
  ${isCta ? `<div class="foot">iPhone・Android 向けに開発中（PWA 予定）</div>` : ""}
  </body></html>`;
}

// 文字・表示・絵が画面からはみ出していないか、文字が絵や表示と重なっていないかを確かめる（はみ出しがあれば生成を止める）
async function assertFits(page, label) {
  const problems = await page.evaluate(() => {
    const W = document.body.clientWidth;
    const H = document.body.clientHeight;
    const out = [];
    const rect = (el) => el.getBoundingClientRect();
    const inside = (r, m) => r.left >= m && r.top >= m && r.right <= W - m && r.bottom <= H - m;
    for (const sel of [".badge", ".art", ".line", ".sub", ".cta-button", ".foot"]) {
      for (const el of document.querySelectorAll(sel)) if (!inside(rect(el), 46)) out.push(`${sel} が枠の外に出ている`);
    }
    const text = document.querySelector(".text");
    if (text.scrollWidth > text.clientWidth + 1) out.push("文字が横にはみ出している");
    const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const lines = [...document.querySelectorAll(".line, .sub, .cta-button")].map(rect);
    for (const sel of [".art", ".badge"]) {
      const r = rect(document.querySelector(sel));
      if (lines.some((l) => overlap(l, r))) out.push(`文字が ${sel} と重なっている`);
    }
    return out;
  });
  if (problems.length) throw new Error(`${label}: ${problems.join("、")}`);
}

function copyMarkdown(ad, timing) {
  const seconds = timing.total.toFixed(1);
  return `# ${ad.name}（${ad.id}）

自動生成ファイル（編集は scripts/ads/ads.config.mjs）。

- 目的: ${ad.purpose}
- 遷移先 URL: \`${landingUrl(ad)}\`（広告マネージャーにはこの URL をそのまま貼る。UTM を消さない・書き換えない）

## 入稿テキスト（掲載用）
| 項目 | 内容 |
|---|---|
| 見出し | ${ad.headline} |
| 本文 | ${ad.primaryText.replace(/\n/g, "<br>")} |
| CTA | ${ad.cta}（${ad.ctaNote}） |

## 入稿ファイル（掲載用データ: upload/）
${FORMATS.map((f) => `- \`upload/video_${f.id}.mp4\`: ${f.label}、${f.width}×${f.height}、H.264、約 ${seconds} 秒、音声あり（AAC 48kHz ステレオ。BGM・効果音・声。平均 ${AUDIO.loudnessLufs} LUFS 前後）
- \`upload/thumbnail_${f.id}.png\`: 静止画サムネイル（${f.label}）`).join("\n")}
- 9:16 は Instagram のリール・ストーリーズ向け、16:9 は 16:9 を求める配置向け。音声と長さはどちらも同じ

## 確認用（完成イメージ: preview/）
${FORMATS.map((f) => `- \`preview/${storyboardName(f)}\`: 全シーンの一覧（${f.label}・縮小）`).join("\n")}

## 音声（Issue #91・D-027）
- BGM・効果音: プログラムで合成した自作の音（scripts/ads/synth-audio.mjs。雰囲気: ${ad.music}）
- 声: ${VOICE.provider} ${VOICE.model}、声「${VOICE.voiceName}」。保存した声は marketing/ads/voice/（台本を変えたら \`npm run ads:voice\`）
- 音を消しても伝わるように、画面の文字は変えない

## シーン構成（最初のシーンで訴求を提示。声は画面の文字とほぼ同じ）
${ad.scenes.map((s, i) => `${i + 1}. ${s.lines.join("")}${s.sub ? `（${s.sub}）` : ""} ／ 声: 「${s.narration}」（${timing.starts[i].toFixed(1)} 秒〜）`).join("\n")}
`;
}

// 9:16 の一覧は従来の名前（storyboard.png）のまま。ほかの比率は比率の名前をつける
const storyboardName = (f) => (f.layout === "portrait" ? "storyboard.png" : `storyboard_${f.id}.png`);
const STORYBOARD_SCALE = { portrait: "270:480", landscape: "480:270" };

const TRIM_SILENCE =
  "silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse";

function ffmpeg(args) {
  execFileSync("ffmpeg", ["-nostdin", "-y", "-loglevel", "error", ...args], { stdio: "inherit" });
}

function durationOf(file) {
  return Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).toString().trim());
}

function measureLoudness(file, loud) {
  const r = spawnSync("ffmpeg", ["-nostdin", "-hide_banner", "-i", file, "-af", `${loud}:print_format=json`, "-f", "null", "-"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`音量の測定に失敗しました: ${r.stderr.slice(-300)}`);
  const json = r.stderr.slice(r.stderr.lastIndexOf("{"), r.stderr.lastIndexOf("}") + 1);
  return JSON.parse(json);
}

// 保存した声が、いまの台本（narration）と声の設定で作られたものかを確かめる（台本だけ変えて声を作り忘れるのを防ぐ）
function checkVoices() {
  const manifest = JSON.parse(readFileSync(VOICE_MANIFEST, "utf8"));
  const stale = "npm run ads:voice で声を作り直してください";
  if (manifest.model !== VOICE.model || manifest.voiceId !== VOICE.voiceId) throw new Error(`声のモデルまたは声が設定と違います。${stale}`);
  for (const ad of ADS) {
    for (const [i, scene] of ad.scenes.entries()) {
      const entry = manifest.files.find((e) => e.ad === ad.id && e.scene === i + 1);
      if (!entry || entry.text !== scene.narration) throw new Error(`${ad.id} 場面${i + 1} の台本と声が一致しません。${stale}`);
      const sha = createHash("sha256").update(readFileSync(join(VOICE_DIR, entry.file))).digest("hex");
      if (sha !== entry.sha256) throw new Error(`${ad.id} 場面${i + 1} の声のファイルが manifest と違います。${stale}`);
    }
  }
}

async function main() {
  checkVoices();
  const { chromium } = require("playwright");
  const browser = await chromium.launch();
  const pages = new Map();
  for (const f of FORMATS) pages.set(f.id, await browser.newPage({ viewport: { width: f.width, height: f.height }, deviceScaleFactor: 1 }));
  for (const ad of ADS) {
    const dir = join(OUT, ad.id);
    const tmp = join(dir, ".frames");
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(join(dir, "upload"), { recursive: true });
    mkdirSync(join(dir, "preview"), { recursive: true });
    mkdirSync(tmp, { recursive: true });
    // 場面の画像を比率ごとに作る
    const framesByFormat = new Map();
    for (const format of FORMATS) {
      const page = pages.get(format.id);
      const frames = [];
      for (const [i, scene] of ad.scenes.entries()) {
        await page.setContent(sceneHtml(scene, format), { waitUntil: "load" });
        await assertFits(page, `${ad.id} ${format.label} 場面 ${i + 1}`);
        const f = join(tmp, `scene-${format.id}-${i + 1}.png`);
        await page.screenshot({ path: f });
        frames.push(f);
      }
      framesByFormat.set(format.id, frames);
      // サムネイル（掲載用）= 最初のシーン
      execFileSync("cp", [frames[0], join(dir, "upload", `thumbnail_${format.id}.png`)]);
    }
    // 声: 前後の無音を削り、長さを測る。場面の長さを声に合わせて決める
    const voices = ad.scenes.map((_, i) => {
      const wav = join(tmp, `voice-${i + 1}.wav`);
      ffmpeg(["-i", join(VOICE_DIR, voiceFile(ad.id, i)), "-af", TRIM_SILENCE, "-ar", String(AUDIO.sampleRate), "-ac", "1", wav]);
      return wav;
    });
    const timing = sceneTiming(voices.map(durationOf));
    // BGM・効果音（自作の合成音）
    const music = join(tmp, "music.wav");
    writeFileSync(music, toWav(synthesizeMusic(ad.music, timing.starts, timing.total, AUDIO.sampleRate), AUDIO.sampleRate));
    // 音声を混ぜる: 声が出ている間は BGM を下げる（サイドチェイン）
    const mixed = join(tmp, "mixed.wav");
    const delays = voices.map((_, i) => `[${i + 1}:a]adelay=${Math.round(timing.voiceStarts[i] * 1000)}:all=1,aformat=channel_layouts=stereo[v${i}]`).join(";");
    ffmpeg([
      "-i", music, ...voices.flatMap((v) => ["-i", v]),
      "-filter_complex",
      `${delays};${voices.map((_, i) => `[v${i}]`).join("")}amix=inputs=${voices.length}:normalize=0,asplit[vo1][vo2];` +
        `[0:a]volume=0.55[m];[m][vo1]sidechaincompress=threshold=0.03:ratio=6:attack=20:release=300[duck];` +
        `[duck][vo2]amix=inputs=2:normalize=0,apad,atrim=0:${timing.total}[a]`,
      "-map", "[a]", "-ar", String(AUDIO.sampleRate), mixed,
    ]);
    // 音量をそろえる（2 回に分けた loudnorm: 1 回目で測り、2 回目でその値を使う）
    const loud = `loudnorm=I=${AUDIO.loudnessLufs}:TP=${AUDIO.truePeakDb}:LRA=11`;
    const measured = measureLoudness(mixed, loud);
    // 動画（掲載用）: シーンを順にクロスフェードでつなぎ、音声を付ける（比率ごと。音声と長さは同じ）
    const { fadeSeconds: f, fps } = VIDEO;
    const audioFilter = (index) =>
      `[${index}:a]${loud}:measured_I=${measured.input_i}:measured_TP=${measured.input_tp}:measured_LRA=${measured.input_lra}` +
      `:measured_thresh=${measured.input_thresh}:offset=${measured.target_offset}:linear=true,aresample=${AUDIO.sampleRate},` +
      // AAC に変換するとピークが少し上がるので、上限より 1 dB 低く抑える
      `alimiter=limit=${(10 ** ((AUDIO.truePeakDb - 1) / 20)).toFixed(4)}:level=disabled[a]`;
    for (const format of FORMATS) {
      const frames = framesByFormat.get(format.id);
      const inputs = frames.flatMap((p, i) => ["-loop", "1", "-framerate", String(fps), "-t", timing.frameSeconds[i].toFixed(3), "-i", p]);
      let chain = "";
      let last = "[0:v]";
      for (let i = 1; i < frames.length; i++) {
        const out = i === frames.length - 1 ? ",format=yuv420p[v]" : `[x${i}]`;
        chain += `${last}[${i}:v]xfade=transition=fade:duration=${f}:offset=${timing.starts[i].toFixed(3)}${out};`;
        last = out;
      }
      ffmpeg([
        ...inputs, "-i", mixed,
        "-filter_complex", `${chain}${audioFilter(frames.length)}`,
        "-map", "[v]", "-map", "[a]", "-r", String(fps), "-c:v", "libx264", "-crf", "23",
        "-c:a", "aac", "-b:a", "128k", "-ar", String(AUDIO.sampleRate), "-ac", "2",
        "-t", String(timing.total), "-movflags", "+faststart", join(dir, "upload", `video_${format.id}.mp4`),
      ]);
      // 確認用: 全シーンを横に並べた一覧（縮小）
      const scale = STORYBOARD_SCALE[format.layout];
      execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...frames.flatMap((p) => ["-i", p]), "-filter_complex", `${frames.map((_, i) => `[${i}:v]scale=${scale}[s${i}]`).join(";")};${frames.map((_, i) => `[s${i}]`).join("")}hstack=inputs=${frames.length}`, join(dir, "preview", storyboardName(format))]);
    }
    rmSync(tmp, { recursive: true, force: true });
    writeFileSync(join(dir, "preview", "README.md"), `確認用の画像です（入稿には upload/ のファイルを使う）。生成元: scripts/ads/ads.config.mjs\n`);
    writeFileSync(join(dir, "copy.md"), copyMarkdown(ad, timing));
    console.log(`  ${ad.id}: 長さ ${timing.total} 秒、場面の開始 ${timing.starts.join(" / ")} 秒`);
    console.log(`rendered ${ad.id}`);
  }
  await browser.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
