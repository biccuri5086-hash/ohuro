import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, expect, test, type Page } from "@playwright/test";
import { toModelInput } from "../../src/lib/photo-check/preprocess";
import { judgeModelOutput } from "../../src/lib/photo-check/postprocess";
import { judgeTowel, summarizeCategories, type Category } from "../../src/lib/photo-check/config";
import { drawPattern, PATTERNS } from "../fixtures/photo-patterns";
import parity from "../fixtures/photo-app-parity.json" with { type: "json" };

// アプリの写真チェック（Issue #136）の計算が、Web 版（MediaPipe Image Classifier）と同じになるかを、実際の MediaPipe で確かめる。
// - 前処理: 入力をそのまま出力するだけの小さなモデル（下の PROBE_MODEL）を MediaPipe で動かし、モデルに入った画素を取り出して、
//   src/lib/photo-check/preprocess.ts の結果と 1 画素ずつ比べる
// - 後処理: 実際のモデルの Web 版の点数と、同じ入力を TFLite で動かして記録した出力（tests/fixtures）に、共有の後処理をかけた結果を比べる
// 画像は、計算で作った模様と、リポジトリの絵だけ。値は Chromium で確かめたものなので、どの設定でも Chromium で動かす。
// アプリの画面・端末の縮小と JPEG の読み取り・端末の TFLite は、ここでは確かめていない。

/** 入力（1×224×224×3 の uint8）を 1×150528 に並べ替えるだけの TFLite（自作。重みも画像も含まない） */
const PROBE_MODEL =
  "CAAAAFRGTDOi////FAAAAEAAAABIAAAAyAEAAAMAAAACAAAAKAAAAAwAAAAAAAYACAAEAAYAAAAEAAAACAAAAAEAAAAATAIABAAEAAQAAAAFAAAAcHJvYmUAAAABAAAAFAAAAAAADgAYABQAEAAMAAgABAAOAAAAFAAAABwAAABMAAAAUAAAAFQAAAAEAAAAbWFpbgAAAAABAAAAEAAAAAAACgAMAAAACAAEAAoAAAAIAAAADAAAAAEAAAACAAAAAgAAAAAAAAABAAAAAQAAAAIAAAABAAAAAAAAAAMAAACgAAAAZAAAAAQAAAB6////EAAAADAAAAAAAAADNAAAAGz///8IAAAAFAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAACAOwcAAABTb2Z0bWF4AAIAAAABAAAAAEwCAAwAFAAQAA8ACAAEAAwAAAAQAAAAAQAAAAAAAAIQAAAABQAAAHNoYXBlAAAAAQAAAAIAAAAAAA4AFAAQAA8AAAAIAAQADgAAABwAAAA4AAAAAAAAAzwAAAAMAAwAAAAAAAgABAAMAAAACAAAABAAAAABAAAAAAAAAAAAAAABAAAAAACAOwYAAABpbWFnZXMAAAQAAAABAAAA4AAAAOAAAAADAAAAAQAAABAAAAAMAAwACwAAAAAABAAMAAAAFgAAAAAAABY=";
const ORIGIN = "http://photo-parity.invalid";
const TASKS = "node_modules/@mediapipe/tasks-vision";

type WebResult = { input: string; categories: Category[]; rgba: string; width: number; height: number };

async function openPage(page: Page) {
  const files: Record<string, { type: string; body: Buffer }> = {
    "/": { type: "text/html", body: Buffer.from("<!doctype html><title>parity</title>") },
    "/vision.mjs": { type: "text/javascript", body: readFileSync(join(TASKS, "vision_bundle.mjs")) },
    "/wasm/vision_wasm_internal.js": { type: "text/javascript", body: readFileSync(join(TASKS, "wasm/vision_wasm_internal.js")) },
    "/wasm/vision_wasm_internal.wasm": { type: "application/wasm", body: readFileSync(join(TASKS, "wasm/vision_wasm_internal.wasm")) },
    "/model.tflite": { type: "application/octet-stream", body: readFileSync("public/lab/models/efficientnet_lite0_int8.tflite") },
    "/probe.tflite": { type: "application/octet-stream", body: Buffer.from(PROBE_MODEL, "base64") },
    "/towel-art.webp": { type: "image/webp", body: readFileSync("src/assets/lp2/towel-art.webp") },
  };
  // 外には何も出さない（MediaPipe の利用状況の送信も含めて、用意したファイル以外は止める）
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    const file = url.origin === ORIGIN ? files[url.pathname] : undefined;
    return file ? route.fulfill({ contentType: file.type, body: file.body }) : route.abort();
  });
  await page.goto(`${ORIGIN}/`);
}

/** Web 版と同じ設定の MediaPipe で判定する。image は、画素（Base64 の RGBA）か、ページから読む絵 */
async function classifyOnWeb(page: Page, image: { rgba: string; width: number; height: number } | { url: string }): Promise<WebResult> {
  return page.evaluate(async (img) => {
    const encode = (bytes: Uint8Array | Uint8ClampedArray) => {
      let s = "";
      for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return btoa(s);
    };
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d")!;
    if ("url" in img) {
      const bitmap = await createImageBitmap(await (await fetch(img.url)).blob());
      const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    } else {
      canvas.width = img.width;
      canvas.height = img.height;
      const pixels = Uint8ClampedArray.from(atob(img.rgba), (c) => c.charCodeAt(0));
      ctx.putImageData(new ImageData(pixels, img.width, img.height), 0, 0);
    }
    const visionUrl = "/vision.mjs";
    const { FilesetResolver, ImageClassifier } = await import(/* webpackIgnore: true */ visionUrl);
    const fileset = await FilesetResolver.forVisionTasks("/wasm");
    const run = async (modelAssetPath: string) => {
      const c = await ImageClassifier.createFromOptions(fileset, {
        baseOptions: { modelAssetPath, delegate: "CPU" },
        runningMode: "IMAGE",
        maxResults: -1,
      });
      const categories = c.classify(canvas).classifications[0].categories as { index: number; categoryName: string; score: number }[];
      c.close();
      return categories;
    };
    const input = new Uint8Array(224 * 224 * 3);
    for (const c of await run("/probe.tflite")) input[c.index] = Math.round(c.score * 256);
    const categories = (await run("/model.tflite")).map((c) => ({ categoryName: c.categoryName, score: c.score }));
    return {
      input: encode(input),
      categories,
      rgba: encode(ctx.getImageData(0, 0, canvas.width, canvas.height).data),
      width: canvas.width,
      height: canvas.height,
    };
  }, image);
}

test.describe("アプリの写真チェックの計算と Web 版の一致（#136）", () => {
  test("前処理は MediaPipe に入る値と 1 画素も違わず、判定は記録した TFLite の出力と同じになる", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await openPage(page);
      for (const pattern of PATTERNS) {
        const pixels = drawPattern(pattern);
        const web = await classifyOnWeb(page, {
          rgba: Buffer.from(pixels.buffer).toString("base64"),
          width: pattern.width,
          height: pattern.height,
        });
        const ours = Buffer.from(toModelInput(pixels, pattern.width, pattern.height));
        expect(ours.equals(Buffer.from(web.input, "base64")), pattern.name).toBe(true);

        const recorded = parity.cases.find((c) => c.name === pattern.name)!;
        const app = judgeModelOutput(new Uint8Array(Buffer.from(recorded.tfliteOutput, "base64")));
        const { categories, bathTowelScore } = summarizeCategories(web.categories);
        const judged = judgeTowel(categories);
        expect(app.verdict, pattern.name).toBe(judged.verdict);
        // 点数は 1/256 刻み。実行環境による推論の丸めの違いだけを許す（2026-12-27 の測定では差 0）
        expect(Math.abs(app.towelScore - judged.towelScore), pattern.name).toBeLessThanOrEqual(3 / 256);
        expect(Math.abs(app.bathTowelScore - bathTowelScore), pattern.name).toBeLessThanOrEqual(3 / 256);
      }

      // リポジトリの絵（タオルの絵）でも、前処理が同じで、Web 版が「タオルらしい」と判定する
      const art = await classifyOnWeb(page, { url: "/towel-art.webp" });
      const ours = Buffer.from(toModelInput(Buffer.from(art.rgba, "base64"), art.width, art.height));
      expect(ours.equals(Buffer.from(art.input, "base64"))).toBe(true);
      expect(judgeTowel(summarizeCategories(art.categories).categories).verdict).toBe("towel");
    } finally {
      await browser.close();
    }
  });
});
