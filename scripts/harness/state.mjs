// 現在地を GitHub と作業ツリーの handoff から読み取り、Markdown で標準出力に生成する。
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { HANDOFF_DIR, checkForbidden, checkFormat, handoffFileName } from "./handoff-check.mjs";

const REPO = "biccuri5086-hash/ohuro";

export function readHandoffs(root = ".") {
  const dir = join(root, HANDOFF_DIR);
  const handoffs = [];
  let unreadable = 0;
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "README.md" || entry.name.endsWith(".auto.md") || entry.isDirectory()) continue;
      if (!entry.isFile() || !/^[A-Za-z0-9._-]+\.md$/.test(entry.name) || checkForbidden(entry.name, "handoff").length) {
        unreadable++;
        continue;
      }
      try {
        const text = readFileSync(join(dir, entry.name), "utf8");
        const branch = text.split(/\r?\n/)[0].slice("# 引き継ぎ: ".length).trim();
        if (checkFormat(text, entry.name).length || checkForbidden(text, entry.name).length || handoffFileName(branch) !== entry.name) {
          unreadable++;
          continue;
        }
        handoffs.push({ name: entry.name, text });
      } catch {
        unreadable++;
      }
    }
  } catch {
    return { handoffs: [], unavailable: true, unreadable: 0 };
  }
  return { handoffs: handoffs.sort((a, b) => a.name.localeCompare(b.name)), unavailable: false, unreadable };
}

function gh(args) {
  return JSON.parse(execFileSync("gh", [...args, "--repo", REPO, "--state", "open", "--limit", "100"], {
    encoding: "utf8", timeout: 10_000, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
  }));
}

export function readGitHub(run = gh) {
  const read = (args) => {
    try {
      const rows = run(args);
      return Array.isArray(rows) ? rows : null;
    } catch {
      return null;
    }
  };
  return {
    prs: read(["pr", "list", "--json", "number,title,isDraft,headRefOid,mergeStateStatus,statusCheckRollup"]),
    issues: read(["issue", "list", "--label", "status:approved", "--json", "number,title"]),
  };
}

function auditState(pr) {
  if (!Array.isArray(pr.statusCheckRollup)) return "未確認";
  const matches = pr.statusCheckRollup.filter((check) =>
    (check.context ?? check.name) === "audit-gate / independent-audit" ||
    (check.name === "independent-audit" && /^(audit[- ]gate)$/i.test(check.workflowName ?? "")),
  );
  let gate = matches[0];
  if (matches.length > 1) {
    const dated = matches.map((check) => ({ check, time: Date.parse(check.startedAt || check.completedAt) }));
    if (dated.some(({ time }) => !Number.isFinite(time))) return "未確認";
    dated.sort((a, b) => b.time - a.time);
    if (dated[0].time === dated[1].time) return "未確認";
    gate = dated[0].check;
  }
  if (["QUEUED", "IN_PROGRESS", "WAITING", "PENDING", "REQUESTED"].includes(gate?.status)) return "待ち";
  const states = { SUCCESS: "通過", FAILURE: "要確認", ERROR: "要確認", CANCELLED: "要確認", TIMED_OUT: "要確認", ACTION_REQUIRED: "要確認", PENDING: "待ち", EXPECTED: "待ち" };
  return states[gate?.state || gate?.conclusion] ?? "未確認";
}

// 取得内容は表示データ。Markdown・Obsidian の埋め込みや HTML を構文として解釈させない。
function literalMarkdown(text) {
  return text.replace(/[&\\`*_[\]{}()<>!#|~+\-=]/g, (character) => `&#${character.codePointAt(0)};`);
}

function itemTitle(item) {
  if (typeof item.title !== "string" || !item.title.trim()) return "";
  if (checkForbidden(item.title, "title").length) return "（題名は非表示）";
  return ` ${literalMarkdown(item.title.replace(/\s+/g, " ").trim())}`;
}

export function renderState(local, github, now = new Date()) {
  const lines = ["# 現在地（生成結果）", `- 生成: ${now.toISOString()}`, "- 正本: リポジトリの handoff・各文書および GitHub の Issue / PR。Obsidian は所有者向けの写し。", "", "## 承認済みの未完了 Issue"];
  if (github.issues === null) lines.push("- GitHub 取得失敗（未確認）");
  else if (!github.issues.length) lines.push("- なし");
  else {
    const valid = github.issues.filter((issue) => Number.isSafeInteger(issue.number) && issue.number > 0);
    for (const issue of valid) lines.push(`- #${issue.number}${itemTitle(issue)}`);
    if (valid.length < github.issues.length) lines.push(`- ${github.issues.length - valid.length} 件の番号が不正（未確認）`);
  }
  if (github.issues?.length === 100) lines.push("- 取得上限100件。全件は GitHub で確認する。");

  lines.push("", "## 未完了 PR");
  if (github.prs === null) lines.push("- GitHub 取得失敗（未確認）");
  else if (!github.prs.length) lines.push("- なし");
  else {
    const valid = github.prs.filter((pr) => Number.isSafeInteger(pr.number) && pr.number > 0);
    for (const pr of valid) {
      const mergeState = ["CLEAN", "BLOCKED", "BEHIND", "DIRTY", "DRAFT", "HAS_HOOKS", "UNSTABLE"].includes(pr.mergeStateStatus) ? pr.mergeStateStatus : "未確認";
      const head = /^[0-9a-f]{40}$/i.test(pr.headRefOid ?? "") ? pr.headRefOid.slice(0, 12) : "未確認";
      lines.push(`- #${pr.number} (${pr.isDraft ? "Draft" : "Open"}) / head: ${head} / マージ状態: ${mergeState} / 独立監査: ${auditState(pr)}${itemTitle(pr)}`);
    }
    if (valid.length < github.prs.length) lines.push(`- ${github.prs.length - valid.length} 件の番号が不正（未確認）`);
  }
  if (github.prs?.length === 100) lines.push("- 取得上限100件。全件は GitHub で確認する。");

  lines.push("", "## 引き継ぎ（この作業ツリーの作業中ファイルのみ）");
  if (local.unavailable) lines.push("- 引き継ぎディレクトリを取得できない（未確認）");
  else if (!local.handoffs.length) lines.push("- この作業ツリーで表示できる作業中ファイルなし。他ブランチの状態は未確認。");
  if (local.unreadable) lines.push(`- ${local.unreadable} 件は読取・書式・禁止情報検査で除外（ファイル内容は表示しない）。`);
  for (const handoff of local.handoffs) {
    lines.push("", `### ${literalMarkdown(handoff.name)}`);
    for (const line of handoff.text.trim().split(/\r?\n/)) lines.push(`> ${literalMarkdown(line)}`);
  }
  return lines.join("\n") + "\n";
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  process.stdout.write(renderState(readHandoffs(root), readGitHub()));
}
