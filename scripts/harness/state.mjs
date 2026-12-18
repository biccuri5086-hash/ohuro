// 現在地を GitHub と作業ツリーの handoff から読み取り、Markdown で標準出力に生成する。
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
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
    prs: read(["pr", "list", "--json", "number,title,isDraft,mergeStateStatus,statusCheckRollup"]),
    issues: read(["issue", "list", "--label", "status:approved", "--json", "number,title"]),
  };
}

function auditState(pr) {
  const gate = pr.statusCheckRollup?.find((check) => (check.context ?? check.name) === "audit-gate / independent-audit");
  const states = { SUCCESS: "通過", FAILURE: "要確認", ERROR: "要確認", PENDING: "待ち", EXPECTED: "待ち" };
  return states[gate?.state ?? gate?.conclusion] ?? "未確認";
}

function itemTitle(item) {
  if (typeof item.title !== "string" || !item.title.trim()) return "";
  if (checkForbidden(item.title, "title").length) return "（題名は非表示）";
  return ` ${item.title.replace(/\s+/g, " ").trim()}`;
}

export function renderState(local, github, now = new Date()) {
  const lines = ["# 現在地（生成結果）", `- 生成: ${now.toISOString()}`, "- 正本: リポジトリの handoff・各文書および GitHub の Issue / PR。Obsidian は所有者向けの写し。", "", "## 承認済みの未完了 Issue"];
  if (github.issues === null) lines.push("- GitHub 取得失敗（未確認）");
  else if (!github.issues.length) lines.push("- なし");
  else for (const issue of github.issues) if (Number.isSafeInteger(issue.number)) lines.push(`- #${issue.number}${itemTitle(issue)}`);
  if (github.issues?.length === 100) lines.push("- 取得上限100件。全件は GitHub で確認する。");

  lines.push("", "## 未完了 PR");
  if (github.prs === null) lines.push("- GitHub 取得失敗（未確認）");
  else if (!github.prs.length) lines.push("- なし");
  else for (const pr of github.prs) {
    if (!Number.isSafeInteger(pr.number)) continue;
    const mergeState = ["CLEAN", "BLOCKED", "BEHIND", "DIRTY", "DRAFT", "HAS_HOOKS", "UNKNOWN", "UNSTABLE"].includes(pr.mergeStateStatus) ? pr.mergeStateStatus : "未確認";
    lines.push(`- #${pr.number} (${pr.isDraft ? "Draft" : "Open"}) / マージ状態: ${mergeState} / 独立監査: ${auditState(pr)}${itemTitle(pr)}`);
  }
  if (github.prs?.length === 100) lines.push("- 取得上限100件。全件は GitHub で確認する。");

  lines.push("", "## 引き継ぎ（この作業ツリーの作業中ファイルのみ）");
  if (local.unavailable) lines.push("- 引き継ぎディレクトリを取得できない（未確認）");
  else if (!local.handoffs.length) lines.push("- この作業ツリーで表示できる作業中ファイルなし。他ブランチの状態は未確認。");
  if (local.unreadable) lines.push(`- ${local.unreadable} 件は読取・書式・禁止情報検査で除外（ファイル内容は表示しない）。`);
  for (const handoff of local.handoffs) {
    lines.push("", handoff.text.trim().replace(/^## /gm, "#### ").replace(/^# /m, "### "));
  }
  return lines.join("\n") + "\n";
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.stdout.write(renderState(readHandoffs(), readGitHub()));
}
