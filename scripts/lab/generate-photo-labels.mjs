#!/usr/bin/env node
// 写真チェックのモデル（EfficientNet-Lite0 int8）に埋め込まれたラベルを取り出し、アプリと共有する TypeScript を作る（Issue #136）。
//   node scripts/lab/generate-photo-labels.mjs
// 一致は tests/unit/photo-app-port.test.ts で確かめる。.tflite の末尾には、ラベルのファイルが ZIP として付いている。

import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { inflateRawSync } from "node:zlib";

export const MODEL_FILE = "public/lab/models/efficientnet_lite0_int8.tflite";
export const LABELS_ENTRY = "labels_without_background.txt";
export const OUTPUT_FILE = "src/lib/photo-check/labels.generated.ts";

/** ZIP の目録（末尾から探す）をたどって、1 つのファイルの中身を取り出す */
export function readZipEntry(buf, name) {
  const end = buf.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
  if (end < 0) throw new Error("ZIP の目録が見つかりません");
  const count = buf.readUInt16LE(end + 10);
  const size = buf.readUInt32LE(end + 12);
  const offset = buf.readUInt32LE(end + 16);
  // ZIP がモデルの後ろに付いているとき、目録の位置がファイルの先頭からか ZIP の先頭からかは作り方で違う
  const start = end - size;
  const shift = start - offset;
  let p = start;
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("ZIP の目録が壊れています");
    const method = buf.readUInt16LE(p + 10);
    const packed = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42) + shift;
    if (buf.toString("utf8", p + 46, p + 46 + nameLen) === name) {
      const dataAt = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(dataAt, dataAt + packed);
      return method === 0 ? Buffer.from(data) : inflateRawSync(data);
    }
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  throw new Error(`${name} が見つかりません`);
}

export function readModelLabels(modelBytes) {
  return readZipEntry(modelBytes, LABELS_ENTRY).toString("utf8").trimEnd().split("\n");
}

export function renderLabels(labels) {
  return [
    "// scripts/lab/generate-photo-labels.mjs が作ったファイル。手で直さない。",
    "// EfficientNet-Lite0（int8。出所とライセンスは lab/assets.json）に埋め込まれた、出力の順のラベル（ImageNet の 1000 種類）。",
    `export const CLASSIFIER_LABELS: readonly string[] = ${JSON.stringify(labels, null, 2).replace(/"\n\]$/, '",\n]')};`,
    "",
  ].join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const labels = readModelLabels(readFileSync(MODEL_FILE));
  writeFileSync(OUTPUT_FILE, renderLabels(labels));
  console.log(`${OUTPUT_FILE} に ${labels.length} 個のラベルを書きました`);
}
