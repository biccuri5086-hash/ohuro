// 引き継ぎファイル（docs/state/handoff/）の検査（Issue #122）。
// - 書式: 見出し・状態・行数の上限（作業中のファイルのみ）
// - 禁止情報: 鍵・トークンの形式（secret-scan の規則を流用）・メールアドレス・認証情報付きの接続文字列
// - 競合対策: PR で変更してよいのは自分のブランチのファイルだけ。保管済み（archive）のファイルは変更しない
// policy-check.mjs から呼ばれる。ヒューリスティックであり、禁止情報がないことを証明するものではない。

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { RULES as SECRET_RULES } from "./secret-scan.mjs";

export const HANDOFF_DIR = "docs/state/handoff";
export const ARCHIVE_DIR = `${HANDOFF_DIR}/archive`;
export const MAX_LINES = 60;
export const STATES = ["実装中", "CI待ち", "監査待ち", "修正中", "人の判断待ち"];
export const REQUIRED_HEADINGS = [
  "## 今わかっていること（事実）",
  "## 次にやること",
  "## 待っていること",
  "## 未解決・推測",
  "## 参照する決定",
];

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;
const CRED_URL_RE = /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i;
const NAME_RE = /^[A-Za-z0-9._-]+\.md$/;

/** ブランチ名 → 引き継ぎファイル名（`/` を `--` に置き換える） */
export function handoffFileName(branch) {
  return `${branch.replace(/\//g, "--")}.md`;
}

/** 禁止情報の検査（作業中・保管済みの両方）。値は返さない */
export function checkForbidden(text, file) {
  const errors = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const at = `${file}:${i + 1}`;
    for (const rule of SECRET_RULES) {
      if (rule.re.test(line)) errors.push(`${at}: 引き継ぎファイルに秘密情報らしき文字列があります [${rule.id}]`);
    }
    if (EMAIL_RE.test(line)) errors.push(`${at}: 引き継ぎファイルにメールアドレスは書けません`);
    if (CRED_URL_RE.test(line)) errors.push(`${at}: 引き継ぎファイルに認証情報付きの接続文字列は書けません`);
  });
  return errors;
}

/** 作業中の引き継ぎファイルの書式の検査 */
export function checkFormat(text, file) {
  const errors = [];
  const lines = text.replace(/\n$/, "").split(/\r?\n/);
  if (lines.length > MAX_LINES) {
    errors.push(`${file}: ${lines.length} 行あります（上限 ${MAX_LINES} 行。詳細は正本の文書・Issue へ移す）`);
  }
  if (!/^# 引き継ぎ: \S+/.test(lines[0] ?? "")) errors.push(`${file}: 1 行目は「# 引き継ぎ: <ブランチ名>」にします`);
  for (const h of REQUIRED_HEADINGS) {
    if (!lines.some((l) => l.trim() === h)) errors.push(`${file}: 見出し「${h}」がありません`);
  }
  const state = lines.map((l) => l.match(/^- 状態: (.+)$/)).find(Boolean);
  if (!state) {
    errors.push(`${file}: 「- 状態: 」の行がありません`);
  } else if (!STATES.includes(state[1].trim())) {
    errors.push(`${file}: 状態は ${STATES.join(" / ")} のどれかにします`);
  }
  return errors;
}

function listMarkdown(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => n.endsWith(".md") && statSync(join(dir, n)).isFile())
    .map((n) => join(dir, n));
}

/** 作業ツリーの引き継ぎファイル全体を検査する */
export function checkHandoffTree() {
  const errors = [];
  for (const file of listMarkdown(HANDOFF_DIR)) {
    const name = file.split("/").pop();
    if (name === "README.md") continue;
    if (!NAME_RE.test(name)) errors.push(`${file}: ファイル名は英数字・「.」「_」「-」だけにします`);
    const text = readFileSync(file, "utf8");
    errors.push(...checkFormat(text, file), ...checkForbidden(text, file));
  }
  for (const file of listMarkdown(ARCHIVE_DIR)) {
    errors.push(...checkForbidden(readFileSync(file, "utf8"), file));
  }
  return errors;
}

/**
 * PR の変更の検査（競合対策）。changes は `git diff --name-status <base>...HEAD` の行を分解したもの。
 * - 作業中のファイル: 変更してよいのは自分のブランチのファイルだけ
 * - 保管済みのファイル: 追加してよいのは自分のブランチの「<日付>--<ファイル名>」だけ。既存の変更・削除は不可
 */
export function checkHandoffChanges(changes, branch) {
  const errors = [];
  if (!branch) return errors;
  const own = handoffFileName(branch);
  for (const { status, path } of changes) {
    if (path.startsWith(`${ARCHIVE_DIR}/`)) {
      const name = path.slice(ARCHIVE_DIR.length + 1);
      if (name === ".gitkeep") continue;
      if (status !== "A") {
        errors.push(`${path}: 保管済みの引き継ぎファイルは変更・削除できません`);
      } else if (!new RegExp(`^\\d{4}-\\d{2}-\\d{2}--${escapeRe(own)}$`).test(name)) {
        errors.push(`${path}: 保管できるのは自分のブランチのファイルだけです（名前は YYYY-MM-DD--${own}）`);
      }
    } else if (path.startsWith(`${HANDOFF_DIR}/`)) {
      const name = path.slice(HANDOFF_DIR.length + 1);
      if (name === "README.md") continue;
      if (name !== own) errors.push(`${path}: ほかのブランチの引き継ぎファイルは変更できません（このブランチのファイルは ${own}）`);
    }
  }
  return errors;
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** `git diff --name-status` の出力を分解する（名前の変更は削除と追加として扱う） */
export function parseNameStatus(out) {
  const changes = [];
  for (const line of out.split("\n").filter(Boolean)) {
    const [status, ...paths] = line.split("\t");
    if (status.startsWith("R")) {
      changes.push({ status: "D", path: paths[0] }, { status: "A", path: paths[1] });
    } else {
      changes.push({ status: status[0], path: paths[0] });
    }
  }
  return changes;
}
