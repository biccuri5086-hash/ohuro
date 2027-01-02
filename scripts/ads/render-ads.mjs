#!/usr/bin/env node
// 広告素材の生成（Issue #15・#91・#99・#102）。ads.config.mjs を元に、シーン画像 → 縦型動画（MP4・BGM と効果音と声つき）・サムネイル・確認用の一覧画像を作る。
// 必要なもの: Playwright（Chromium）、ffmpeg、日本語フォント（IPAGothic）。CI では実行しない（生成物をコミットする）。
// 音声: BGM・効果音は synth-audio.mjs で合成した自作の音。声は marketing/ads/voice/ に保存した ElevenLabs の声（npm run ads:voice で作る）。
// 場面の長さは声の長さに合わせて決める（timing.mjs）。この処理は API を呼ばない。
// 使用素材: キャラクターは画像生成 AI のコンセプト画像（src/assets/characters/*.webp、台帳 art/characters.json、D-015）、
// 家具は同じく画像生成 AI の画像（src/assets/furniture/*.webp、台帳 art/furniture.json、D-018）、ガチャの機械は
// src/assets/props/gacha.webp（台帳 art/props.json、Issue #97）、それ以外は本スクリプト内のオリジナル SVG。フォントは IPA ゴシック（art/ASSETS.json に記録）。
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { ADS, AUDIO, FORMATS, landingUrl, thumbnailFile, VIDEO, videoFile, VOICE } from "./ads.config.mjs";
import { synthesizeMusic, toWav } from "./synth-audio.mjs";
import { sceneTiming } from "./timing.mjs";
import { VOICE_DIR, VOICE_MANIFEST, sameVoiceSettings, voiceFile } from "./voice-files.mjs";

const require = createRequire(import.meta.url);
const OUT = join(process.cwd(), "marketing", "ads");
const L = "#5b3f33";

// キャラクターの画像（Issue #54）。SVG の場面の中に data URI で埋め込む（外部の読み込みをしない）
function character(id, x, y, size, extra = "") {
  const b64 = readFileSync(join(process.cwd(), "src", "assets", "characters", `${id}.webp`)).toString("base64");
  return `<image href="data:image/webp;base64,${b64}" x="${x}" y="${y}" width="${size}" height="${size}"${extra}/>`;
}

// 家具（src/assets/furniture/、台帳 art/furniture.json、D-018）と小物（src/assets/props/、台帳 art/props.json）の画像（Issue #97）。
// 縦横比を保って (x, y, w, h) の枠に収める
function picture(dir, id, x, y, w, h) {
  const b64 = readFileSync(join(process.cwd(), "src", "assets", dir, `${id}.webp`)).toString("base64");
  return `<image href="data:image/webp;base64,${b64}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMax meet"/>`;
}
const furniture = (id, x, y, w, h) => picture("furniture", id, x, y, w, h);
const prop = (id, x, y, w, h) => picture("props", id, x, y, w, h);

const coin = (x, y, r = 34) => `<g transform="translate(${x} ${y})"><circle r="${r}" fill="#ffd35c" stroke="${L}" stroke-width="6"/><circle r="${r * 0.62}" fill="none" stroke="#e3a92a" stroke-width="5"/><circle cx="${-r * 0.25}" cy="${-r * 0.2}" r="${r * 0.14}" fill="#fff"/></g>`;

const ART = {
  // 広告 A（Issue #101 の案 1）: 今のペットの絵を使い回す。「成長」は同じ絵の大きさの違いで示す（新しい絵は作らない）
  pet: `<svg viewBox="0 0 600 520">${character("furopen", 100, 20, 400)}</svg>`,
  grow: `<svg viewBox="0 0 600 520">
    ${character("furopen", 10, 250, 170)}
    <path d="M205 340 H300" stroke="${L}" stroke-width="12" stroke-linecap="round"/><path d="M285 310 L320 340 L285 370" fill="none" stroke="${L}" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>
    ${character("furopen", 310, 90, 290)}</svg>`,
  "pet-coins": `<svg viewBox="0 0 600 520">${character("furopen", 100, 10, 400)}${coin(110, 380)}${coin(500, 360)}${coin(470, 120, 28)}${coin(130, 150, 26)}</svg>`,
  // ガチャの機械は所有者が ChatGPT で作った画像（Issue #97）
  gacha: `<svg viewBox="0 0 600 560">
    <ellipse cx="300" cy="530" rx="200" ry="18" fill="#e8d8c4"/>
    ${prop("gacha", 90, 10, 420, 525)}
    ${coin(505, 440, 40)}${coin(95, 400, 30)}</svg>`,
  // 集めた家具を棚の上に並べる（家具は D-018 の画像）
  collection: `<svg viewBox="0 0 600 520">
    ${character("mizuhane", 0, 150, 300)}
    <rect x="300" y="226" width="290" height="16" rx="8" fill="#e8c39a" stroke="${L}" stroke-width="5"/>
    <rect x="300" y="456" width="290" height="16" rx="8" fill="#e8c39a" stroke="${L}" stroke-width="5"/>
    ${furniture("andon", 310, 60, 120, 168)}${furniture("hanakazari", 450, 60, 120, 168)}
    ${furniture("rattan-chair", 300, 300, 140, 158)}${furniture("tansu", 445, 320, 145, 138)}
    <path d="M150 90l12 26 28 4-20 20 5 28-25-13-25 13 5-28-20-20 28-4z" fill="#ffd35c" stroke="${L}" stroke-width="5" stroke-linejoin="round"/></svg>`,
  room: `<svg viewBox="0 0 640 400">
    <rect x="4" y="4" width="632" height="392" rx="26" fill="#fff4e4" stroke="${L}" stroke-width="8"/>
    <rect x="8" y="290" width="624" height="102" rx="20" fill="#e8c39a"/><path d="M8 290h624" stroke="${L}" stroke-width="6"/>
    ${furniture("marumado", 52, 40, 150, 150)}
    ${furniture("bookshelf", 452, 110, 160, 190)}
    ${furniture("andon", 40, 180, 100, 150)}
    <ellipse cx="320" cy="350" rx="150" ry="22" fill="#bfe0c8" stroke="${L}" stroke-width="5"/>
    ${character("yuzunyan", 225, 112, 190)}
    ${furniture("chabudai", 205, 230, 230, 135)}</svg>`,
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
  // 事前登録特典（Issue #150）: 限定お湯わらし「あさひぎつね」（台帳 art/characters.json。生成元は所有者の申告）と、無料の 10 連ガチャを 1 枚に並べて見せる
  bonus: `<svg viewBox="0 0 600 520">
    <ellipse cx="170" cy="440" rx="150" ry="13" fill="#e8d8c4"/><ellipse cx="445" cy="470" rx="125" ry="12" fill="#e8d8c4"/>
    ${character("asahigitsune", -10, 60, 360)}
    ${prop("gacha", 300, 90, 290, 380)}
    ${coin(318, 430, 24)}
    <g transform="translate(550 98)"><circle r="52" fill="#ffd35c" stroke="${L}" stroke-width="6"/><circle r="40" fill="none" stroke="#e3a92a" stroke-width="4"/>
    <text y="13" text-anchor="middle" font-size="38" font-weight="bold" fill="#3b2a22">10連</text></g>
    <path d="M40 60l8 18 20 2-14 14 3 19-17-9-17 9 3-19-14-14 20-2z" fill="#ffd35c" stroke="${L}" stroke-width="5" stroke-linejoin="round"/>
    <rect x="30" y="414" width="280" height="62" rx="31" fill="#fff4e4" stroke="${L}" stroke-width="6"/>
    <text x="170" y="457" text-anchor="middle" font-size="38" font-weight="bold" fill="#3b2a22">あさひぎつね</text></svg>`,
  "cta-bonus": `<svg viewBox="0 0 600 480">${character("asahigitsune", 0, 10, 360)}${character("mizuhane", 300, 80, 290)}</svg>`,
  cta: `<svg viewBox="0 0 600 480">${character("yuzukapi", 20, 20, 300)}${character("mizuhane", 280, 0, 310)}</svg>`,
};

// 場面の HTML（note: 文字の下の小さな注記。foot: 最後の場面の下の注記。ads.config.mjs の scenes）。縦並び（9:16・4:5）は上から「表示・絵・文字」、横並び（16:9、layout.side）は左に絵・右に文字
function sceneHtml(scene, format) {
  const isCta = scene.art.startsWith("cta");
  const p = format.layout;
  const lineSize = (base) => (!isCta && scene.lines.length >= 4 ? Math.round(base * 0.82) : base); // 4 行の場面は文字を小さくして枠に収める
  const place = p.side
    ? `.art { top: ${p.artTop}px; left: ${p.artLeft}px; }
  .text { top: ${p.textTop}px; bottom: ${p.textBottom}px; left: ${p.textLeft}px; right: ${p.textRight}px; display: flex; flex-direction: column; justify-content: center; }
  .line { font-size: ${isCta ? 104 : lineSize(p.lineSize)}px; }
  .foot { bottom: ${p.footBottom}px; }`
    : `.art { top: ${p.artTop}px; left: 50%; transform: translateX(-50%); }
  .text { top: ${p.textTop}px; left: 80px; right: 80px; }
  .foot { top: ${p.footTop}px; }`;
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; }
  html, body { width: ${format.width}px; height: ${format.height}px; }
  body { background: #fdf6ec; font-family: "IPAGothic", "IPAPGothic", sans-serif; color: #3b2a22; position: relative; overflow: hidden; }
  .frame { position: absolute; inset: 36px; border: 10px solid ${L}; border-radius: 48px; background: ${isCta ? "#fff4e4" : "#fdf6ec"}; }
  .badge { position: absolute; top: ${p.badgeTop}px; left: 50%; transform: translateX(-50%); white-space: nowrap; padding: 14px 34px; border: 6px solid ${L}; border-radius: 999px; background: #ffe7c7; font-size: 40px; font-weight: bold; }
  .art { position: absolute; width: ${p.artWidth}px; height: ${p.artHeight}px; display: flex; align-items: center; justify-content: center; }
  .art svg { width: 100%; height: 100%; }
  .text { position: absolute; text-align: center; }
  .line { font-size: ${isCta ? 104 : lineSize(88)}px; font-weight: bold; line-height: 1.3; white-space: nowrap; }
  .sub { margin-top: 32px; font-size: 46px; font-weight: bold; }
  .note { margin-top: 24px; font-size: 34px; color: #6a5448; }
  .cta-button { margin: 40px auto 0; width: 760px; padding: 30px 0; border: 8px solid ${L}; border-radius: 28px; background: #2b7bb9; color: #fff; font-size: 56px; font-weight: bold; box-shadow: 0 10px 0 #1d5a88; }
  .foot { position: absolute; left: 80px; right: 80px; text-align: center; font-size: 34px; color: #6a5448; }
  ${place}
  ${scene.art === "bonus" && !p.side ? ".line { font-size: 62px; } .note { margin-top: 12px; }" : ""}
  ${scene.art === "cta-bonus" && !p.side ? ".line { font-size: 86px; } .sub { margin-top: 12px; font-size: 38px; } .cta-button { margin-top: 16px; padding: 12px 0; } .foot { top: auto; bottom: 60px; }" : ""}
  </style></head><body>
  <div class="frame"></div>
  <div class="badge">開発中のアプリ・コンセプトイメージ</div>
  <div class="art">${ART[scene.art]}</div>
  <div class="text">${scene.lines.map((l) => `<div class="line">${l}</div>`).join("")}
  ${scene.sub ? `<div class="sub">${scene.sub}</div>` : ""}
  ${scene.note ? `<div class="note">${scene.note}</div>` : ""}
  ${isCta ? `<div class="cta-button">無料で事前登録</div>` : ""}</div>
  ${scene.foot || isCta ? `<div class="foot">${scene.foot ?? "iPhone・Android 向けに開発中"}</div>` : ""}
  </body></html>`;
}

// 文字・表示・絵が枠（内側 46px）からはみ出していないか、文字が絵や表示と重なっていないかを、描画した結果で確かめる（Issue #102）
async function assertFits(page, label) {
  const problems = await page.evaluate(() => {
    const W = document.body.clientWidth;
    const H = document.body.clientHeight;
    const out = [];
    const rect = (el) => el.getBoundingClientRect();
    const inside = (r, m) => r.left >= m && r.top >= m && r.right <= W - m && r.bottom <= H - m;
    for (const sel of [".badge", ".art", ".line", ".sub", ".note", ".cta-button", ".foot"]) {
      for (const el of document.querySelectorAll(sel)) if (!inside(rect(el), 46)) out.push(`${sel} が枠の外に出ている`);
    }
    const text = document.querySelector(".text");
    if (text.scrollWidth > text.clientWidth + 1) out.push("文字が横にはみ出している");
    const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const lines = [...document.querySelectorAll(".line, .sub, .note, .cta-button")].map(rect);
    for (const sel of [".art", ".badge", ".foot"]) {
      const element = document.querySelector(sel);
      if (!element) continue;
      const r = rect(element);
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
- 遷移先 URL: \`${landingUrl(ad)}\`（広告マネージャーにはこの URL をそのまま貼る。UTM を消さない・書き換えない。\`{{...}}\` は Meta が配信時に置き換えるので、波かっこのまま貼る）

## 入稿テキスト（掲載用）
| 項目 | 内容 |
|---|---|
| 見出し | ${ad.headline} |
| 本文 | ${ad.primaryText.replace(/\n/g, "<br>")} |
| CTA | ${ad.cta}（${ad.ctaNote}） |

## 入稿ファイル（掲載用データ: upload/）
配置ごとに比率の違う動画を使い分ける（Meta 広告マネージャーの「配置ごとに素材をカスタマイズ」で設定する。Issue #99）。
内容・長さ・音声はどの比率も同じ。H.264、約 ${seconds} 秒、音声あり（AAC 48kHz ステレオ。BGM・効果音・声。平均 ${AUDIO.loudnessLufs} LUFS 前後）

| 配置 | 比率 | 動画 | サムネイル |
|---|---|---|---|
${FORMATS.map((f) => `| ${f.placement} | ${f.id.replace("x", ":")}（${f.width}×${f.height}） | \`upload/${videoFile(f)}\` | \`upload/${thumbnailFile(f)}\` |`).join("\n")}

## 確認用（完成イメージ: preview/）
- \`preview/storyboard.png\`: 全シーンの一覧（9:16、縮小）
${FORMATS.filter((f) => f.id !== "9x16").map((f) => `- \`preview/storyboard_${f.id}.png\`: 全シーンの一覧（${f.id.replace("x", ":")}、縮小）`).join("\n")}

## 音声（Issue #91・D-027）
- BGM・効果音: プログラムで合成した自作の音（scripts/ads/synth-audio.mjs。雰囲気: ${ad.music}）
- 声: ${VOICE.provider} ${VOICE.model}、声「${VOICE.voiceName}」。保存した声は marketing/ads/voice/（台本を変えたら \`npm run ads:voice\`）
- 音を消しても伝わるように、画面の文字は変えない

## シーン構成（最初のシーンで訴求を提示。声は画面の文字とほぼ同じ）
${ad.scenes.map((s, i) => `${i + 1}. ${s.lines.join("")}${s.sub ? `（${s.sub}）` : ""} ／ 声: 「${s.narration}」（${timing.starts[i].toFixed(1)} 秒〜）`).join("\n")}
`;
}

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
  if (!sameVoiceSettings(manifest, VOICE)) throw new Error(`声の設定（モデル・声・設定値）が保存済みの声と違います。${stale}`);
  for (const ad of ADS) {
    for (const [i, scene] of ad.scenes.entries()) {
      const entry = manifest.files.find((e) => e.ad === ad.id && e.scene === i + 1);
      if (!entry || entry.text !== scene.narration) throw new Error(`${ad.id} 場面${i + 1} の台本と声が一致しません。${stale}`);
      const sha = createHash("sha256").update(readFileSync(join(VOICE_DIR, entry.file))).digest("hex");
      if (sha !== entry.sha256) throw new Error(`${ad.id} 場面${i + 1} の声のファイルが manifest と違います。${stale}`);
    }
  }
}

// 一部の広告だけ作り直す（例: --only=ad_a_v2,ad_b_v2）。配信中の素材（v1）のファイルを作り直さないために使う
const onlyArg = process.argv.find((a) => a.startsWith("--only="));
const only = onlyArg ? onlyArg.slice("--only=".length).split(",") : null;

async function main() {
  checkVoices();
  if (only) for (const id of only) if (!ADS.some((a) => a.id === id)) throw new Error(`--only に指定した広告がありません: ${id}`);
  const { chromium } = require("playwright");
  const browser = await chromium.launch();
  for (const ad of ADS.filter((a) => !only || only.includes(a.id))) {
    const dir = join(OUT, ad.id);
    const tmp = join(dir, ".frames");
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(join(dir, "upload"), { recursive: true });
    mkdirSync(join(dir, "preview"), { recursive: true });
    mkdirSync(tmp, { recursive: true });
    // 場面の画像を比率ごとに作る（Issue #99）
    const framesByFormat = {};
    for (const format of FORMATS) {
      const page = await browser.newPage({ viewport: { width: format.width, height: format.height }, deviceScaleFactor: 1 });
      const frames = [];
      for (const [i, scene] of ad.scenes.entries()) {
        await page.setContent(sceneHtml(scene, format), { waitUntil: "load" });
        await assertFits(page, `${ad.id} ${format.id} 場面 ${i + 1}`);
        const f = join(tmp, `scene-${format.id}-${i + 1}.png`);
        await page.screenshot({ path: f });
        frames.push(f);
      }
      await page.close();
      framesByFormat[format.id] = frames;
      // サムネイル（掲載用）= 最初のシーン
      copyFileSync(frames[0], join(dir, "upload", thumbnailFile(format)));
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
    // 動画（掲載用）: シーンを順にクロスフェードでつなぎ、音声を付ける。音声と場面の長さは比率によらず共通
    const { fadeSeconds: f, fps } = VIDEO;
    const audioFilter = (n) =>
      `[${n}:a]${loud}:measured_I=${measured.input_i}:measured_TP=${measured.input_tp}:measured_LRA=${measured.input_lra}` +
      `:measured_thresh=${measured.input_thresh}:offset=${measured.target_offset}:linear=true,aresample=${AUDIO.sampleRate},` +
      // AAC に変換するとピークが少し上がるので、上限より 1 dB 低く抑える
      `alimiter=limit=${(10 ** ((AUDIO.truePeakDb - 1) / 20)).toFixed(4)}:level=disabled[a]`;
    for (const format of FORMATS) {
      const frames = framesByFormat[format.id];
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
        "-t", String(timing.total), "-movflags", "+faststart", join(dir, "upload", videoFile(format)),
      ]);
      // 確認用: 全シーンを横に並べた一覧（縮小。9:16 は従来どおり storyboard.png）
      const board = format.id === "9x16" ? "storyboard.png" : `storyboard_${format.id}.png`;
      execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...frames.flatMap((p) => ["-i", p]), "-filter_complex", `${frames.map((_, i) => `[${i}:v]scale=${format.layout.side ? 480 : 270}:-2[s${i}]`).join(";")};${frames.map((_, i) => `[s${i}]`).join("")}hstack=inputs=${frames.length}`, join(dir, "preview", board)]);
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
