#!/usr/bin/env node
// DECISIONS.md から検索用の索引を生成する。正本は書き換えない。
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const INDEX_FILE = "docs/state/DECISIONS_INDEX.md";
const ID = "D-(?:[1-9]\\d*-[1-9]\\d*|\\d{3,})";
const ID_FULL = new RegExp(`^${ID}$`);
const HEAD = new RegExp(`^## (${ID}):\\s*(.+)$`);
const IDS = new RegExp(`${ID}(?![\\d-])`, "g");

export function splitDecisionEntries(text) {
  const entries = [];
  let current;
  for (const line of text.split(/\r?\n/)) {
    const head = line.match(HEAD);
    if (head) {
      current = { id: head[1], title: head[2].trim(), lines: [line] };
      entries.push(current);
    } else if (/^## /.test(line)) current = undefined;
    else current?.lines.push(line);
  }
  return entries;
}

function field(entry, name) {
  const prefix = `- ${name}:`;
  return entry.lines.find((line) => line.startsWith(prefix))?.slice(prefix.length).trim() ?? "";
}

function ids(text) {
  return text.match(IDS) ?? [];
}

/** 新しい記録だけは Issue 固有の番号を必須にする。旧番号の既存記録は保持する。 */
export function checkNewDecisionIds(baseText, headText) {
  const existing = new Set(splitDecisionEntries(baseText).map((entry) => entry.id));
  return splitDecisionEntries(headText)
    .filter((entry) => !existing.has(entry.id) && !/^D-[1-9]\d*-[1-9]\d*$/.test(entry.id))
    .map((entry) => `${entry.id}: 新しい決定番号は D-<Issue番号>-<連番> 形式にしてください`);
}

function explicitTargets(entry, name, byId) {
  const value = field(entry, name);
  if (!value) return [];
  const targets = value.split(/[、,・\s]+/).filter(Boolean);
  if (!targets.length || targets.some((target) => !ID_FULL.test(target) || !byId.has(target) || target === entry.id)) {
    throw new Error(`${entry.id}: ${name}に有効な別の決定番号を指定してください（${value}）`);
  }
  return targets;
}

function readEntries(text) {
  const entries = splitDecisionEntries(text);
  const seen = new Set();
  for (const line of text.split(/\r?\n/)) {
    if (/^## D-\d/.test(line) && !HEAD.test(line)) throw new Error("決定番号または見出しの形式が不正です");
  }
  for (const entry of entries) {
    if (seen.has(entry.id)) throw new Error(`決定番号が重複しています: ${entry.id}`);
    seen.add(entry.id);
    entry.date = field(entry, "日付").match(/^\d{4}-\d{2}-\d{2}/)?.[0];
    entry.state = field(entry, "状態");
    if (!entry.date || !entry.state) throw new Error(`${entry.id}: 日付または状態がありません`);
    entry.replacedBy = new Set();
    entry.partialBy = new Set();
  }
  return entries;
}

/** Issue 固有の連番。欠番を埋めず、既存決定の番号には触れない。 */
export function nextDecisionId(text, issue) {
  if (!/^[1-9]\d*$/.test(String(issue))) throw new Error("Issue 番号には正の整数を指定してください");
  let max = 0n;
  for (const entry of readEntries(text)) {
    const match = entry.id.match(new RegExp(`^D-${issue}-([1-9]\\d*)$`));
    if (match && BigInt(match[1]) > max) max = BigInt(match[1]);
  }
  return `D-${issue}-${max + 1n}`;
}

function linkReplacements(entries) {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  for (const entry of entries) {
    const full = explicitTargets(entry, "置換対象", byId);
    const partial = explicitTargets(entry, "一部変更対象", byId);
    const replaced = entry.state.match(/^置換[（(]\s*→\s*([^）)]+)[）)]/);
    for (const target of ids(replaced?.[1] ?? "")) {
      if (target !== entry.id && byId.has(target)) entry.replacedBy.add(target);
    }
    // 提案だけで既存判断を無効にしない。旧記録の部分変更は全体の置換と区別する。
    if (!/^(承認|決定)/.test(entry.state)) continue;
    for (const line of entry.lines) {
      const plain = line.replaceAll("**", "");
      const direct = plain.match(new RegExp(`^(?:- 変更内容:|\\s*(?:[-*]|\\d+\\.))\\s*(${ID})\\s*を置き換える[。.]?\\s*$`));
      if (direct) full.push(direct[1]);
      const partialMatches = plain.matchAll(new RegExp(`(${ID})(?: の一部変更|（[^）]*）を一部変更)`, "g"));
      for (const match of partialMatches) partial.push(match[1]);
      const quoted = plain.matchAll(new RegExp(`(${ID}(?:・${ID})*) の「[^」]+」を[^。]*?置き換える`, "g"));
      for (const match of quoted) partial.push(...ids(match[1]));
    }
    for (const target of full) if (target !== entry.id) byId.get(target)?.replacedBy.add(entry.id);
    for (const target of partial) if (target !== entry.id) byId.get(target)?.partialBy.add(entry.id);
  }
}

function cell(value) {
  return String(value).replaceAll("|", "\\|");
}

function table(entries) {
  const rows = ["| 番号 | 題名 | 日付 | 状態（正本の先頭） | 置換先 | 一部変更先 |", "|---|---|---|---|---|---|"];
  for (const entry of entries) {
    const state = entry.state.split(/[（(。]/)[0].trim();
    rows.push(`| ${entry.id} | ${cell(entry.title)} | ${entry.date} | ${cell(state)} | ${[...entry.replacedBy].join("、") || "—"} | ${[...entry.partialBy].join("、") || "—"} |`);
  }
  if (!entries.length) rows.push("| — | 明示された該当記録なし | — | — | — | — |");
  return rows.join("\n");
}

export function renderDecisionIndex(text) {
  const entries = readEntries(text);
  linkReplacements(entries);
  entries.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id, "en", { numeric: true }));
  const excluded = (entry) => /^(却下|置換)/.test(entry.state) || entry.replacedBy.size > 0;
  return [
    "# 決定の索引（自動生成）",
    "",
    "正本は [DECISIONS.md](../../DECISIONS.md)。`npm run decisions:index` で生成し、手で編集しない。状態の補足・判断の適用範囲は正本を確認する。",
    "状態が却下・置換の記録と、後続の承認・決定で全体が置き換えられた記録を「採用しない判断」に示す。一部変更は全体の却下ではない。過去の自由記述の関係は、明示された書式・文言を抽出した範囲のみ掲載する。",
    "",
    "## 採用中・提案・記録（状態別に確認）",
    "",
    table(entries.filter((entry) => !excluded(entry))),
    "",
    "## 採用しない判断（却下・置換）",
    "",
    table(entries.filter(excluded)),
    "",
  ].join("\n");
}

export function checkDecisionIndex(source, index) {
  try {
    return index.replace(/\r\n/g, "\n") === renderDecisionIndex(source) ? [] : ["決定索引が正本と一致しません。npm run decisions:index で再生成してください"];
  } catch (error) {
    return [`決定索引: ${error.message}`];
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const source = readFileSync("DECISIONS.md", "utf8");
    const [option, issue] = process.argv.slice(2);
    if (option === "--next") console.log(nextDecisionId(source, issue));
    else if (option === "--check") {
      const errors = checkDecisionIndex(source, readFileSync(INDEX_FILE, "utf8"));
      if (errors.length) throw new Error(errors.join("\n"));
      console.log("決定索引: 一致");
    } else if (option === undefined) writeFileSync(INDEX_FILE, renderDecisionIndex(source), "utf8");
    else throw new Error("使い方: npm run decisions:index [-- --check | -- --next <Issue番号>]");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
