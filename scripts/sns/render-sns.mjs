// SNS 投稿の画像・動画を作る。使い方: marketing/sns/README.md
//   node scripts/sns/render-sns.mjs ig-001 x-003      番号で指定
//   node scripts/sns/render-sns.mjs --day 5           ネタ帳の 5 日目（Instagram と X を 1 件ずつ）
//   node scripts/sns/render-sns.mjs --file my.json    自分で書いた 1 件
// 出力: .sns-out/<id>/（画像・動画と、コピーして使う post.txt）。投稿・予約はしない。
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { bgm } from "./bgm.mjs";
import { FADE, ROOT, SIZES, overflowCheck, stageHtml, timeline } from "./stage.mjs";
import { xHtml } from "./x-cards.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const FPS = 30;
const load = (f) => JSON.parse(readFileSync(join(ROOT, "marketing/sns", f), "utf8"));
const { values: opt, positionals } = parseArgs({ allowPositionals: true, options: { day: { type: "string" }, file: { type: "string" }, out: { type: "string", default: join(ROOT, ".sns-out") } } });

function pick() {
  if (opt.file) return [JSON.parse(readFileSync(opt.file, "utf8"))].flat();
  const ig = load("ideas-instagram.json"), x = load("ideas-x.json");
  if (opt.day) {
    const d = Number(opt.day) - 1;
    if (!Number.isInteger(d) || d < 0) throw new Error("--day は 1 以上の整数で指定してください");
    return [ig[d % ig.length], x[d % x.length]];
  }
  return positionals.map((id) => [...ig, ...x].find((p) => p.id === id) ?? (() => { throw new Error(`${id} はネタ帳にありません`); })());
}

async function open(browser, html, size, dir, k = 0) {
  const page = await browser.newPage({ viewport: size, deviceScaleFactor: 1 });
  // フォントを file:// から読むため、HTML もファイルに置いて開く
  const f = join(dir, `.page-${k}.html`);
  writeFileSync(f, html);
  await page.goto(pathToFileURL(f).href);
  await page.evaluate(async () => { await window.ready; await document.fonts.ready; await Promise.all([...document.images].map((i) => i.decode())); });
  rmSync(f);
  return page;
}

async function assertFits(page, id) {
  const bad = await page.evaluate(overflowCheck);
  if (bad.length) throw new Error(`${id}: 文字がはみ出しています。短くしてください → ${bad.join(" / ")}`);
}

async function renderReel(browser, post, dir) {
  const { total } = timeline(post.scenes), frames = Math.round(total * FPS), html = stageHtml(post, "reel");
  const wav = join(dir, ".bgm.wav"), out = join(dir, "reel.mp4");
  writeFileSync(wav, bgm(total));
  const ff = spawn("ffmpeg", ["-y", "-loglevel", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(FPS), "-i", "-", "-i", wav,
    "-vf", "scale=out_range=tv:out_color_matrix=bt709", "-c:v", "libx264", "-crf", "19", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
    "-c:a", "aac", "-b:a", "160k", "-t", String(total), "-movflags", "+faststart", out], { stdio: ["pipe", "inherit", "inherit"] });
  const done = once(ff, "close");
  // 複数のページで手分けして撮り、順番どおりに ffmpeg へ渡す
  const pages = await Promise.all(Array.from({ length: Math.min(4, availableParallelism()) }, (_, k) => open(browser, html, SIZES.reel, dir, k)));
  await assertFits(pages[0], post.id);
  for (let i = 0; i < frames; i += pages.length) {
    const shots = await Promise.all(pages.map(async (p, k) => {
      if (i + k >= frames) return null;
      await p.evaluate((t) => window.seek(t), (i + k) / FPS);
      return p.screenshot({ type: "jpeg", quality: 94 });
    }));
    for (const s of shots) if (s && !ff.stdin.write(s)) await once(ff.stdin, "drain");
  }
  ff.stdin.end();
  const [code] = await done;
  if (code !== 0) throw new Error(`ffmpeg が失敗しました（${code}）`);
  // 表紙（リールのカバー画像）
  await pages[0].evaluate((t) => window.seek(t, true), Math.min(1, post.scenes[0].sec / 2));
  await pages[0].screenshot({ path: join(dir, "cover.png") });
  await Promise.all(pages.map((p) => p.close()));
  rmSync(wav);
}

async function renderCards(browser, post, dir) {
  const page = await open(browser, stageHtml(post, "cards"), SIZES.cards, dir), { starts } = timeline(post.scenes);
  await assertFits(page, post.id);
  for (const [i, t] of starts.entries()) {
    // 前の場面と重ならない時刻で止める
    await page.evaluate((x) => window.seek(x, true), t + Math.min(FADE + 0.6, post.scenes[i].sec * 0.9));
    await page.screenshot({ path: join(dir, `${i + 1}.png`) });
  }
  await page.close();
}

async function renderX(browser, post, dir) {
  const page = await open(browser, xHtml(post), SIZES.x, dir);
  await assertFits(page, post.id);
  await page.screenshot({ path: join(dir, "x.png") });
  await page.close();
}

const posts = pick();
if (!posts.length) throw new Error("作る投稿を指定してください（例: --day 1 / ig-001）");
const browser = await chromium.launch();
try {
  for (const post of posts) {
    const dir = join(opt.out, post.id), t0 = Date.now();
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    if (post.template) await renderX(browser, post, dir);
    else if (post.format === "reel") await renderReel(browser, post, dir);
    else await renderCards(browser, post, dir);
    const body = post.template ? post.text : `${post.caption}\n\n${post.hashtags.join(" ")}`;
    writeFileSync(join(dir, "post.txt"), `${body}\n`);
    console.log(`${post.id}（${post.title}）→ ${dir}  ${((Date.now() - t0) / 1000).toFixed(1)}秒`);
  }
} finally {
  await browser.close();
}
