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
import {
  checkDecisionFiles,
  checkDecisionSource,
  checkNewDecisionIds,
  DECISION_FILE_RE,
  DECISIONS_DIR,
  joinDecisionSource,
  LEGACY_FILE,
  readDecisionFiles,
  splitDecisionEntries,
} from "./decision-index.mjs";
import { fileURLToPath } from "node:url";
import { checkHandoffChanges, checkHandoffTree, HANDOFF_DIR, parseNameStatus } from "./handoff-check.mjs";

const CODE_EXT = /\.(?:[cm]?[jt]sx?)$/;
const SCAN_ROOTS = ["src", "supabase/functions", "public"];
const ROOT_FILES = ["next.config.ts", "next.config.mjs", "next.config.js", "middleware.ts", "proxy.ts"];
// アプリ（Expo / React Native。D-037）。生成物（書き出し・ネイティブのフォルダー）は検査しない
const MOBILE_ROOT = "mobile";
const MOBILE_SKIP_DIRS = new Set(["ios", "android", "dist", "web-build"]);
const PACKAGE_FILES = ["package.json", "mobile/package.json"];

/** アプリのコードは全体が端末で動くため、"use client" の有無に関わらずクライアントとして検査する */
export const isMobileFile = (file) => /^mobile\//.test(file.replaceAll("\\", "/"));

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

export const FORBIDDEN_3D_PACKAGES = [
  /^three$/,
  /^@react-three\//,
  /^babylonjs/,
  /^@babylonjs\//,
  /^playcanvas$/,
  /^expo-three$/,
  /^react-native-filament$/,
];

const TEST_FILE_RE = /(^|\/)(tests?|__tests__)\/|\.(test|spec)\.[cm]?[jt]sx?$/;

/** 1ファイル分のソースを検査する */
export function checkSource(text, file, { testRulesOnly = false } = {}) {
  const errors = [];
  if (testRulesOnly) return checkTestRules(text, file);
  const isMobile = isMobileFile(file);
  const isClient = isMobile || /^\s*["']use client["']/m.test(text);

  for (const host of FORBIDDEN_AI_ENDPOINTS) {
    if (text.includes(host)) {
      errors.push(`${file}: 外部AI API (${host}) の参照は禁止です。写真解析は端末内で行います`);
    }
  }
  if (/NEXT_PUBLIC_[A-Z0-9_]*SERVICE_ROLE/.test(text)) {
    errors.push(`${file}: service_role キーを NEXT_PUBLIC_ で公開してはいけません`);
  }
  if (/EXPO_PUBLIC_[A-Z0-9_]*SERVICE_ROLE/.test(text)) {
    errors.push(`${file}: service_role キーを EXPO_PUBLIC_ で公開してはいけません`);
  }
  if (isClient && /SUPABASE_SERVICE_ROLE_KEY|service_role/.test(text)) {
    errors.push(`${file}: クライアントコンポーネントから service_role を参照しています`);
  }
  if (isClient && /from\s+["']@\/server\//.test(text)) {
    errors.push(`${file}: クライアントコンポーネントから src/server を import しています`);
  }
  // import ... from・import "..."・import()・require() のどれでも、../ で始まる src/server への参照を検出する
  if (isMobile && /["'`](?:\.\.\/)+src\/server(?:\/|["'`])/.test(text)) {
    errors.push(`${file}: アプリから src/server を読み込んではいけません（サーバー専用の処理です）`);
  }
  if (!isMobile && /(^|\/)src\/server\//.test(file) && !/import\s+["']server-only["']/.test(text)) {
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
      if (/\b(?:it|test|describe)\.(?:skip|todo)\s*\(/.test(line) && !/policy:allow-skip\s+D-(?:[1-9]\d*-[1-9]\d*|\d{3,})(?![\w-])/.test(line)) {
        errors.push(`${file}:${i + 1}: テストの skip には決定の記録（docs/decisions/ か DECISIONS.md）の承認番号 (policy:allow-skip D-xxx) が必要です`);
      }
    });
  }
  return errors;
}

/** package.json の依存関係を検査する（3D化の禁止など） */
export function checkPackageJson(pkg, file = "package.json") {
  const errors = [];
  const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
  for (const name of Object.keys(deps)) {
    if (FORBIDDEN_3D_PACKAGES.some((re) => re.test(name))) {
      errors.push(`${file}: 3D ライブラリ (${name}) は禁止です。ゲーム表現はすべて2Dです`);
    }
  }
  return errors;
}

/** 削除されたファイル一覧からテスト削除を検出する */
export function checkDeletedFiles(deleted, allowTestRemoval) {
  if (allowTestRemoval) return [];
  return deleted
    .filter((f) => TEST_FILE_RE.test(f))
    .map((f) => `${f}: テストファイルの削除には相談役の承認（ラベル approved:test-removal）が必要です`);
}

// 決定の記録（DECISIONS.md と docs/decisions/）: AI は「提案」までしか記録できない。「承認」（または「決定」）と書くなら、
// 承認の証跡に所有者の GitHub コメントの URL が要る（DECISIONS.md 冒頭の規則・Issue #72）
const APPROVED_STATE_RE = /^-\s*状態:\s*(?:承認|決定)/;
const APPROVAL_URL_RE =
  /https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/(?:pull|issues)\/\d+#(?:issuecomment-|discussion_r|pullrequestreview-)\d+/;

/** 比べるときは、空行・区切り線（--- など）と行末の空白を除く（整形だけの変更は記録の変更とみなさない） */
function normalizeEntry(lines) {
  return lines
    .map((l) => l.trimEnd())
    .filter((l) => !/^\s*(?:-{3,}|\*{3,}|_{3,})?\s*$/.test(l))
    .join("\n");
}

/**
 * base と HEAD の決定の記録を記録（## D-xxx）ごとに比べ、追加・変更された記録の ID を返す。
 * 行番号ではなく記録の中身で比べるので、行の削除・空行への置き換え・整形のどれでも判定がぶれない（Codex 指摘 PR #74）
 */
export function changedDecisionIds(baseText, headText) {
  const byId = (text) => {
    const map = new Map();
    for (const e of splitDecisionEntries(text)) {
      map.set(e.id, [map.get(e.id), normalizeEntry(e.lines)].filter((v) => v !== undefined).join("\n\n"));
    }
    return map;
  };
  const before = byId(baseText);
  const ids = new Set();
  for (const [id, body] of byId(headText)) {
    if (before.get(id) !== body) ids.add(id);
  }
  return ids;
}

/**
 * 決定の記録の本文から、承認の証跡のない「承認」の記録を見つける。
 * changedIds（記録の ID の集合）を渡すと、その記録だけを検査する。省くと、すべての記録を検査する
 */
export function checkDecisionEntries(text, changedIds) {
  const errors = [];
  for (const e of splitDecisionEntries(text)) {
    if (changedIds && !changedIds.has(e.id)) continue;
    const body = e.lines.slice(1);
    if (!body.some((l) => APPROVED_STATE_RE.test(l.trim()))) continue;
    const evidence = body.find((l) => /^-\s*承認の証跡:/.test(l.trim())) ?? "";
    if (!APPROVAL_URL_RE.test(evidence)) {
      errors.push(
        `決定の記録 ${e.id}: 状態を「承認」にするには、承認の証跡に所有者の GitHub コメントの URL（…#issuecomment-…）が必要です。URL が付くまでは「提案」にしてください`,
      );
    }
  }
  return errors;
}

/** base と HEAD の分岐点にあった決定の記録（DECISIONS.md と docs/decisions/。なければ空） */
function decisionsAtMergeBase(base) {
  const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const show = (mb, path) => {
    try {
      return git("show", `${mb}:${path}`);
    } catch {
      return "";
    }
  };
  try {
    const mb = git("merge-base", base, "HEAD").trim();
    const files = git("ls-tree", "-z", "--name-only", mb, "--", `${DECISIONS_DIR}/`)
      .split("\0")
      .map((path) => path.slice(DECISIONS_DIR.length + 1))
      .filter((name) => DECISION_FILE_RE.test(name))
      .map((name) => ({ name, text: show(mb, `${DECISIONS_DIR}/${name}`) }));
    const legacy = show(mb, LEGACY_FILE);
    return { legacy, source: joinDecisionSource(legacy, files) };
  } catch {
    return { legacy: "", source: "" };
  }
}

/**
 * 決定の記録の検査。base を渡すと、分岐点からの追加・変更も検査する。
 * DECISIONS.md の過去の記録を docs/decisions/ へ移す・書き写すことは認めない
 */
export function checkDecisions({ base, root = "." } = {}) {
  const legacyPath = join(root, LEGACY_FILE);
  const legacy = existsSync(legacyPath) ? readFileSync(legacyPath, "utf8") : "";
  const files = readDecisionFiles(root);
  const head = joinDecisionSource(legacy, files);
  const errors = [...checkDecisionFiles(files), ...checkDecisionSource(head)];
  if (!base) return errors;
  const before = decisionsAtMergeBase(base);
  const past = new Set(splitDecisionEntries(before.legacy).map((e) => e.id));
  for (const { name } of files) {
    const id = name.match(DECISION_FILE_RE)?.[1];
    if (id && past.has(id)) {
      errors.push(`${DECISIONS_DIR}/${name}: DECISIONS.md の過去の記録は移さず、書き写さないでください`);
    }
  }
  errors.push(...checkNewDecisionIds(before.source, head));
  const changed = changedDecisionIds(before.source, head);
  if (changed.size > 0) errors.push(...checkDecisionEntries(head, changed));
  return errors;
}

/** skipDirs は dir の直下にだけ適用する（生成物のフォルダー名と同じ名前の深い階層は検査する） */
function walk(dir, out = [], skipDirs = new Set()) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (!skipDirs.has(name)) walk(p, out);
    } else if (CODE_EXT.test(name)) {
      out.push(p);
    }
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
  const files = [
    ...SCAN_ROOTS.flatMap((r) => walk(r)),
    ...ROOT_FILES.filter((f) => existsSync(f)),
    ...walk(MOBILE_ROOT, [], MOBILE_SKIP_DIRS),
    ...walk("tests"),
  ];
  for (const file of files) {
    // ハーネス自身のテストは検出パターンを含むため、テスト規則（.only/.skip）のみ適用する
    const testRulesOnly = file.startsWith("tests/harness/");
    errors.push(...checkSource(readFileSync(file, "utf8"), file, { testRulesOnly }));
  }
  for (const pkgFile of PACKAGE_FILES) {
    if (existsSync(pkgFile)) errors.push(...checkPackageJson(JSON.parse(readFileSync(pkgFile, "utf8")), pkgFile));
  }
  if (base) errors.push(...checkDeletedFiles(deletedSince(base), allowTestRemoval));
  errors.push(...checkDecisions({ base }));
  // 引き継ぎファイル（Issue #122）
  errors.push(...checkHandoffTree());
  if (base) errors.push(...checkHandoffChanges(handoffChangesSince(base), currentBranch()));
  return errors;
}

function handoffChangesSince(base) {
  const out = execFileSync("git", ["diff", "--name-status", "-z", `${base}...HEAD`, "--", HANDOFF_DIR], {
    encoding: "utf8",
  });
  return parseNameStatus(out);
}

/** PR のブランチ名。CI（pull_request）では GITHUB_HEAD_REF、手元では現在のブランチ */
function currentBranch() {
  if (process.env.GITHUB_HEAD_REF) return process.env.GITHUB_HEAD_REF;
  try {
    const b = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8" }).trim();
    return b === "HEAD" ? "" : b;
  } catch {
    return "";
  }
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
