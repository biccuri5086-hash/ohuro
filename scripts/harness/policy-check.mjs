#!/usr/bin/env node
// 製品ポリシーの機械検査（CLAUDE.md の絶対禁止事項のうち、静的に検出できるもの）。
// ヒューリスティックであり、違反がないことを証明するものではない。最終確認は独立監査が行う。
//
// 使い方:
//   node scripts/harness/policy-check.mjs                 # 作業ツリー全体の内容検査
//   node scripts/harness/policy-check.mjs --base origin/main  # 加えてテスト削除の検出
// テスト削除が承認済み（PR ラベル approved:test-removal）の場合のみ ALLOW_TEST_REMOVAL=true を渡す。

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const CODE_EXT = /\.(?:[cm]?[jt]sx?)$/;
const SCAN_ROOTS = ["src", "supabase/functions", "public"];
const ROOT_FILES = ["next.config.ts", "next.config.mjs", "next.config.js", "middleware.ts", "proxy.ts"];

// 入浴前後の写真を外部AIへ送らないための検査。端末内推論のみ許可する。
export const FORBIDDEN_AI_ENDPOINTS = [
  "api.openai.com",
  "api.anthropic.com",
  "generativelanguage.googleapis.com",
  "vision.googleapis.com",
  "aiplatform.googleapis.com",
  "rekognition.",
  "cognitiveservices.azure.com",
  "api-inference.huggingface.co",
  "router.huggingface.co",
  "api.clarifai.com",
  "api.replicate.com",
];

export const FORBIDDEN_3D_PACKAGES = [/^three$/, /^@react-three\//, /^babylonjs/, /^@babylonjs\//, /^playcanvas$/];

const TEST_FILE_RE = /(^|\/)(tests?|__tests__)\/|\.(test|spec)\.[cm]?[jt]sx?$/;

/** 1ファイル分のソースを検査する */
export function checkSource(text, file, { testRulesOnly = false } = {}) {
  const errors = [];
  if (testRulesOnly) return checkTestRules(text, file);
  const isClient = /^\s*["']use client["']/m.test(text);

  for (const host of FORBIDDEN_AI_ENDPOINTS) {
    if (text.includes(host)) {
      errors.push(`${file}: 外部AI API (${host}) の参照は禁止です。写真解析は端末内で行います`);
    }
  }
  if (/NEXT_PUBLIC_[A-Z0-9_]*SERVICE_ROLE/.test(text)) {
    errors.push(`${file}: service_role キーを NEXT_PUBLIC_ で公開してはいけません`);
  }
  if (isClient && /SUPABASE_SERVICE_ROLE_KEY|service_role/.test(text)) {
    errors.push(`${file}: クライアントコンポーネントから service_role を参照しています`);
  }
  if (isClient && /from\s+["']@\/server\//.test(text)) {
    errors.push(`${file}: クライアントコンポーネントから src/server を import しています`);
  }
  if (/(^|\/)src\/server\//.test(file) && !/import\s+["']server-only["']/.test(text)) {
    errors.push(`${file}: src/server 配下のモジュールは import "server-only" が必要です`);
  }
  if (
    isClient &&
    /Math\.random|getRandomValues/.test(text) &&
    /gacha|lottery|reward|coin|ガチャ|コイン|報酬/i.test(`${file}\n${text}`)
  ) {
    errors.push(`${file}: ガチャ・報酬・コインの抽選や確定をクライアントで行ってはいけません`);
  }
  if (/\.storage\s*\.\s*from\s*\(/.test(text)) {
    errors.push(`${file}: Supabase Storage の利用は承認が必要です（入浴写真の保存禁止のため）`);
  }
  errors.push(...checkTestRules(text, file));
  return errors;
}

function checkTestRules(text, file) {
  const errors = [];
  if (TEST_FILE_RE.test(file)) {
    text.split(/\r?\n/).forEach((line, i) => {
      if (/\b(?:it|test|describe)\.only\s*\(/.test(line)) {
        errors.push(`${file}:${i + 1}: .only はコミットできません`);
      }
      if (/\b(?:it|test|describe)\.(?:skip|todo)\s*\(/.test(line) && !/policy:allow-skip\s+D-\d{3,}/.test(line)) {
        errors.push(`${file}:${i + 1}: テストの skip には DECISIONS.md の承認番号 (policy:allow-skip D-xxx) が必要です`);
      }
    });
  }
  return errors;
}

/** package.json の依存関係を検査する（3D化の禁止など） */
export function checkPackageJson(pkg) {
  const errors = [];
  const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
  for (const name of Object.keys(deps)) {
    if (FORBIDDEN_3D_PACKAGES.some((re) => re.test(name))) {
      errors.push(`package.json: 3D ライブラリ (${name}) は禁止です。ゲーム表現はすべて2Dです`);
    }
  }
  return errors;
}

/** 削除されたファイル一覧からテスト削除を検出する */
export function checkDeletedFiles(deleted, allowTestRemoval) {
  if (allowTestRemoval) return [];
  return deleted
    .filter((f) => TEST_FILE_RE.test(f))
    .map((f) => `${f}: テストファイルの削除には人間の承認（ラベル approved:test-removal）が必要です`);
}

// DECISIONS.md: AI は「提案」までしか記録できない。「承認」（または「決定」）と書くなら、
// 承認の証跡に所有者の GitHub コメントの URL が要る（DECISIONS.md 冒頭の規則・Issue #72）
const APPROVED_STATE_RE = /^-\s*状態:\s*(?:承認|決定)/;
const APPROVAL_URL_RE =
  /https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/(?:pull|issues)\/\d+#(?:issuecomment-|discussion_r|pullrequestreview-)\d+/;

/**
 * DECISIONS.md の本文と、変更された行番号（1 始まり）から、承認の証跡のない「承認」の記録を見つける。
 * changedLines を省くと、すべての記録を検査する
 */
export function checkDecisionEntries(text, changedLines) {
  const errors = [];
  const entries = [];
  const all = text.split(/\r?\n/);
  // 空行・区切り線だけの変更は、直前の記録の変更として扱わない（末尾への追記で前の記録を誤検出しないため）
  const changed = changedLines && new Set([...changedLines].filter((n) => !/^\s*(?:---)?\s*$/.test(all[n - 1] ?? "")));
  all.forEach((line, i) => {
    const head = line.match(/^## (D-\d{3,})/);
    if (head) entries.push({ id: head[1], start: i + 1, lines: [] });
    else if (/^## /.test(line)) entries.push({ id: null, start: i + 1, lines: [] });
    else entries.at(-1)?.lines.push(line);
  });
  entries.forEach((e, k) => {
    if (!e.id) return;
    const end = k + 1 < entries.length ? entries[k + 1].start - 1 : Infinity;
    if (changed && ![...changed].some((n) => n >= e.start && n <= end)) return;
    if (!e.lines.some((l) => APPROVED_STATE_RE.test(l.trim()))) return;
    const evidence = e.lines.find((l) => /^-\s*承認の証跡:/.test(l.trim())) ?? "";
    if (!APPROVAL_URL_RE.test(evidence)) {
      errors.push(
        `DECISIONS.md ${e.id}: 状態を「承認」にするには、承認の証跡に所有者の GitHub コメントの URL（…#issuecomment-…）が必要です。URL が付くまでは「提案」にしてください`,
      );
    }
  });
  return errors;
}

/** base からの差分で、DECISIONS.md の追加・変更された行番号（HEAD 側） */
/**
 * `git diff --unified=0` の出力から、変更後のファイルで変わった行の番号を集める。
 * 削除だけのハンク（`+N,0`）は変更後に行が残らないため、削除した位置の前後の行（N と N+1）を変更行として扱う。
 * 証跡の行だけを消す変更も、その記録の変更として検査するため（Codex 指摘 PR #74）。空行は checkDecisionEntries が無視する。
 * ただし、消した行が空行・区切り線（---）だけのハンクは整形の変更とみなし、前後の記録を検査対象にしない（Codex 指摘 PR #74 の 2 件目）
 */
export function parseChangedLines(diffText) {
  const lines = new Set();
  const hunks = [...diffText.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@.*$/gm)];
  hunks.forEach((m, k) => {
    const startLine = Number(m[1]);
    const count = m[2] === undefined ? 1 : Number(m[2]);
    if (count === 0) {
      const body = diffText.slice(m.index + m[0].length, k + 1 < hunks.length ? hunks[k + 1].index : undefined);
      const removed = body.split("\n").filter((l) => l.startsWith("-") && !/^--- (a\/|b\/|\/dev\/null)/.test(l));
      const formattingOnly =
        removed.length > 0 && removed.every((l) => /^(\s*|-{3,}|\*{3,}|_{3,})$/.test(l.slice(1).trim()));
      if (formattingOnly) return;
      if (startLine > 0) lines.add(startLine);
      lines.add(startLine + 1);
      return;
    }
    for (let i = 0; i < count; i++) lines.add(startLine + i);
  });
  return lines;
}

function changedDecisionLines(base) {
  const out = execFileSync("git", ["diff", "--unified=0", `${base}...HEAD`, "--", "DECISIONS.md"], {
    encoding: "utf8",
  });
  return parseChangedLines(out);
}

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (CODE_EXT.test(name)) out.push(p);
  }
  return out;
}

function deletedSince(base) {
  const out = execFileSync("git", ["diff", "--name-only", "--diff-filter=D", `${base}...HEAD`], {
    encoding: "utf8",
  });
  return out.split("\n").filter(Boolean);
}

export function runPolicyCheck({ base, allowTestRemoval } = {}) {
  const errors = [];
  const files = [...SCAN_ROOTS.flatMap((r) => walk(r)), ...ROOT_FILES.filter((f) => existsSync(f)), ...walk("tests")];
  for (const file of files) {
    // ハーネス自身のテストは検出パターンを含むため、テスト規則（.only/.skip）のみ適用する
    const testRulesOnly = file.startsWith("tests/harness/");
    errors.push(...checkSource(readFileSync(file, "utf8"), file, { testRulesOnly }));
  }
  if (existsSync("package.json")) {
    errors.push(...checkPackageJson(JSON.parse(readFileSync("package.json", "utf8"))));
  }
  if (base) errors.push(...checkDeletedFiles(deletedSince(base), allowTestRemoval));
  if (base && existsSync("DECISIONS.md")) {
    const changed = changedDecisionLines(base);
    if (changed.size > 0) errors.push(...checkDecisionEntries(readFileSync("DECISIONS.md", "utf8"), changed));
  }
  return errors;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const idx = process.argv.indexOf("--base");
  const base = idx > -1 ? process.argv[idx + 1] : undefined;
  const errors = runPolicyCheck({ base, allowTestRemoval: process.env.ALLOW_TEST_REMOVAL === "true" });
  if (errors.length > 0) {
    console.error("ポリシー検査で違反を検出しました:");
    for (const e of errors) console.error(`  ${e}`);
    process.exit(1);
  }
  console.log("policy-check: 違反なし");
}
