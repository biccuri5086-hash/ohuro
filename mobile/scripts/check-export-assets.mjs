#!/usr/bin/env node
// 書き出したアプリ（.expo-export-check。`npm run export:check` の結果）に、写真チェックのモデルが入っていて、
// 中身が台帳（../lab/assets.json）のハッシュと同じことを確かめる（Issue #136。D-020）。
// 使わないモデル（自分のタオルの登録用など）が混ざっていないことも見る。

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const MODEL_ID = "efficientnet-lite0-int8";
const mobileDir = fileURLToPath(new URL("..", import.meta.url));
const outDir = join(mobileDir, ".expo-export-check");
const ledger = JSON.parse(readFileSync(join(mobileDir, "../lab/assets.json"), "utf8"));
const expected = ledger.assets.find((a) => a.id === MODEL_ID).sha256;

const metadata = JSON.parse(readFileSync(join(outDir, "metadata.json"), "utf8"));
for (const platform of ["ios", "android"]) {
  const models = (metadata.fileMetadata[platform]?.assets ?? []).filter((a) => a.ext === "tflite");
  const hashes = models.map(({ path }) => {
    const file = join(outDir, path);
    return existsSync(file) ? createHash("sha256").update(readFileSync(file)).digest("hex") : "ファイルなし";
  });
  if (hashes.length !== 1 || hashes[0] !== expected) {
    console.error(`${platform}: 書き出しに入ったモデルが台帳（${MODEL_ID}）と違います: ${hashes.join(", ") || "なし"}`);
    process.exit(1);
  }
  console.log(`${platform}: 台帳と同じモデル（${MODEL_ID}）が書き出しに入っています`);
}
