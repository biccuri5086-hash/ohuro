#!/usr/bin/env node
// DECISIONS.md を全文（約 4.4 万字）読まずに、決定の一覧と 1 件だけを引くための道具。
// 生成物はコミットしない（読むたびに DECISIONS.md から作る）。並行する PR が DECISIONS.md に追記しても、
// 索引のずれで CI が落ちたり衝突したりしないため。DECISIONS.md は書き換えない（追記のみの方針）。
//
// 使い方:
//   node scripts/harness/decisions-index.mjs            # 全件の 1 行一覧（番号・日付・状態・種別・題名）
//   node scripts/harness/decisions-index.mjs --tail 10  # 新しい方から 10 件だけ
//   node scripts/harness/decisions-index.mjs D-037      # D-037 の本文だけ

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// D-045 のような番号（将来の D-<Issue番号>-<連番> も許す）。書式の例の D-xxx は決定ではない
const HEADING = /^## (D-\d+(?:-\d+)?): (.*)$/;

/** 「状態」欄を短くする。置換は置換先を残す（例: 置換（→ D-017）→ 置換→D-017） */
export function shortStatus(raw) {
  const text = (raw ?? "").trim();
  if (!text) return "不明";
  const replaced = text.match(/^置換[（(]\s*→\s*(D-\d+(?:-\d+)?)/);
  if (replaced) return `置換→${replaced[1]}`;
  return text.split(/[（(。、，,]/)[0].trim() || "不明";
}

/** 欄（`- 日付: ...` 形式）の値を返す。なければ空文字 */
function field(lines, name) {
  const prefix = `- ${name}:`;
  const line = lines.find((l) => l.startsWith(prefix));
  return line ? line.slice(prefix.length).trim() : "";
}

/** DECISIONS.md の本文から決定ごとの記録を取り出す */
export function parseDecisions(markdown) {
  const entries = [];
  let current = null;
  let inFence = false;
  for (const line of markdown.split("\n")) {
    if (line.startsWith("```")) inFence = !inFence;
    const m = inFence ? null : line.match(HEADING);
    if (m) {
      current = { id: m[1], title: m[2].trim(), lines: [line] };
      entries.push(current);
    } else if (current) {
      current.lines.push(line);
    }
  }
  return entries.map((e) => {
    const body = e.lines.slice(1);
    return {
      id: e.id,
      title: e.title,
      date: field(body, "日付") || "-",
      status: shortStatus(field(body, "状態")),
      kind: field(body, "種別").split(/[（(]/)[0].trim() || "-",
      text: e.lines.join("\n").replace(/\n+$/, ""),
    };
  });
}

export function formatIndex(entries) {
  return entries.map((e) => `${e.id} | ${e.date} | ${e.status} | ${e.kind} | ${e.title}`).join("\n");
}

export function findEntry(entries, id) {
  const wanted = id.toUpperCase();
  return entries.find((e) => e.id.toUpperCase() === wanted) ?? null;
}

/** @returns {{ out: string, code: number }} */
export function run(argv, markdown) {
  const entries = parseDecisions(markdown);
  const tail = argv.indexOf("--tail");
  if (tail !== -1) {
    const n = Number.parseInt(argv[tail + 1] ?? "", 10);
    if (!Number.isInteger(n) || n <= 0) return { out: "--tail には 1 以上の整数が要ります", code: 2 };
    return { out: formatIndex(entries.slice(-n)), code: 0 };
  }
  const id = argv.find((a) => /^d-/i.test(a));
  if (id) {
    const entry = findEntry(entries, id);
    return entry ? { out: entry.text, code: 0 } : { out: `${id} は DECISIONS.md にありません`, code: 1 };
  }
  return { out: formatIndex(entries), code: 0 };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const file = new URL("../../DECISIONS.md", import.meta.url);
  const { out, code } = run(process.argv.slice(2), readFileSync(file, "utf8"));
  (code === 0 ? process.stdout : process.stderr).write(`${out}\n`);
  process.exit(code);
}
