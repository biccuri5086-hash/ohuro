#!/usr/bin/env node
// 写真チェックの試作（Issue #38）で使う MediaPipe の WASM を、node_modules から public/lab/mediapipe/wasm へ写す。
// 実行時に外部の CDN から読み込まないため。写したファイルはリポジトリに入れない（.gitignore）。
// 台帳（lab/assets.json）のハッシュと違う場合は止める（知らないうちに中身が変わらないように）。

import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ledger = JSON.parse(readFileSync("lab/assets.json", "utf8"));
const pkg = ledger.assets.find((a) => a.id === "mediapipe-tasks-vision");
const src = join("node_modules", "@mediapipe", "tasks-vision");
const dest = join("public", "lab", "mediapipe", "wasm");

const installed = JSON.parse(readFileSync(join(src, "package.json"), "utf8")).version;
if (installed !== pkg.version) {
  console.error(`@mediapipe/tasks-vision の版が台帳と違います（台帳 ${pkg.version}・実際 ${installed}）`);
  process.exit(1);
}

mkdirSync(dest, { recursive: true });
for (const f of pkg.served) {
  const from = join(src, f.file);
  const hash = createHash("sha256").update(readFileSync(from)).digest("hex");
  if (hash !== f.sha256) {
    console.error(`${f.file} のハッシュが台帳と違います`);
    process.exit(1);
  }
  copyFileSync(from, join(dest, f.file.split("/").pop()));
}
console.log(`MediaPipe の WASM を ${dest} に写しました（${pkg.served.length} 件）`);
