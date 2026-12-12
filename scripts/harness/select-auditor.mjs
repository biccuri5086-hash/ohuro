#!/usr/bin/env node
// 監査役の自動選定（D-036）。監査を始めるときに、実装担当ごとの候補順と各候補の利用枠の残量から監査役を 1 者選ぶ。
//
// 残量の入力（quota）: { <候補>: [{ window, remaining(0〜1), observedAt(ISO), source }] }
// - 取得できた枠がすべて新しく、どれも閾値より多い → ok（新しい残量を確認できた候補として優先）
// - 新しい枠のどれかが閾値以下 → low（選ばない）
// - 枠がない・すべて古い → unknown（ok の候補がいないときに、候補順で選ぶ）
// - コンテキストウィンドウの空きは契約の利用残量ではないため、入力にあっても捨てる
// 判定ロジックは純関数にし、単体テストで模擬データを使って確かめる。CLI は GitHub への投稿だけを行う。

import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const RECORD_MARKER = "ohuro-auditor-selection";
const CONTEXT_RE = /context/i;

/** 候補 1 者の残量を ok / low / unknown に分類する */
export function classifyCandidate(windows, { threshold, maxAgeMinutes, now }) {
  const notes = [];
  const usable = [];
  for (const w of windows ?? []) {
    if (!w || CONTEXT_RE.test(String(w.window)) || CONTEXT_RE.test(String(w.source))) {
      notes.push(`${w?.window ?? "?"}: コンテキストの空きは利用残量ではないため不使用`);
      continue;
    }
    const remaining = Number(w.remaining);
    const at = Date.parse(w.observedAt);
    if (!Number.isFinite(remaining) || remaining < 0 || remaining > 1 || !Number.isFinite(at)) {
      notes.push(`${w.window}: 値が不正のため不明扱い`);
      continue;
    }
    const ageMin = (now - at) / 60000;
    if (ageMin > maxAgeMinutes || ageMin < -5) {
      notes.push(`${w.window}: 情報が古い（${Math.round(ageMin)} 分前）ため不明扱い`);
      continue;
    }
    usable.push({ window: w.window, remaining });
  }
  const pct = (r) => `${Math.round(r * 100)}%`;
  const low = usable.filter((w) => w.remaining <= threshold);
  if (low.length > 0) {
    return { status: "low", notes, summary: low.map((w) => `${w.window} 残り ${pct(w.remaining)}`).join("、") };
  }
  if (usable.length === 0) return { status: "unknown", notes, summary: "残量不明" };
  return { status: "ok", notes, summary: usable.map((w) => `${w.window} 残り ${pct(w.remaining)}`).join("、") };
}

/**
 * @param {{implementer: string, quota: object, config: object, now?: number, exclude?: string[]}} input
 * @returns {{auditor: string|null, status: "selected"|"waiting", reason: string, chain: object[]}}
 */
export function selectAuditor({ implementer, quota, config, now = Date.now(), exclude = [] }) {
  const order = config.candidates?.[implementer];
  if (!Array.isArray(order)) throw new Error(`実装担当 ${implementer} の候補順が設定にありません`);
  const opts = { threshold: config.lowRemainingThreshold, maxAgeMinutes: config.maxQuotaAgeMinutes, now };
  const chain = order
    .filter((c) => c !== implementer && !exclude.includes(c))
    .map((name) => ({ name, ...classifyCandidate(quota?.[name], opts) }));
  const th = `${Math.round(config.lowRemainingThreshold * 100)}%`;
  const skipped = chain.filter((c) => c.status === "low").map((c) => `${c.name}（${c.summary}。閾値 ${th} 以下）`);
  const skipText = skipped.length ? `。見送り: ${skipped.join("、")}` : "";
  const ok = chain.find((c) => c.status === "ok");
  if (ok) {
    return { auditor: ok.name, status: "selected", reason: `${ok.name} の残量を確認（${ok.summary}）${skipText}`, chain };
  }
  const unknown = chain.find((c) => c.status === "unknown");
  if (unknown) {
    return {
      auditor: unknown.name,
      status: "selected",
      reason: `残量を確認できた候補なし。候補順で残量不明の ${unknown.name} を選択${skipText}`,
      chain,
    };
  }
  return { auditor: null, status: "waiting", reason: `候補が尽きたため監査待ち${skipText}`, chain };
}

/** 監査役が利用上限で完了できなかったときの引き継ぎ（上限 maxLimitHandoffs 回）。有料 API には移らない */
export function handoffAfterLimit({ implementer, quota, config, tried, now = Date.now() }) {
  const handoffs = tried.length - 1;
  if (handoffs >= (config.maxLimitHandoffs ?? 1)) {
    return { auditor: null, status: "waiting", reason: "利用上限による引き継ぎは 1 回までのため監査待ち", chain: [] };
  }
  const next = selectAuditor({ implementer, quota, config, now, exclude: tried });
  if (next.auditor) next.reason = `${tried.at(-1)} が利用上限で完了できなかったため引き継ぎ。${next.reason}`;
  return next;
}

/** Codex の応答が利用上限による中断かを判定する（文言は設定の正規表現。実物の文言は未確認） */
export function isCodexLimitMessage(body, config) {
  return new RegExp(config.codexLimitPattern ?? "usage limit", "i").test(String(body ?? ""));
}

// ---------- 残量の取得元（アダプタ） ----------

/** Claude Code クラウドセッションの rate_limit_event（list_events）から。utilization は使用率 */
export function fromClaudeRateLimitEvent(event) {
  const info = event?.rate_limit_event?.internal_anthropic_catchall?.rate_limit_info ?? event?.rate_limit_info;
  const windows = info?.unifiedWindows ?? {};
  const observedAt = event?.created_at;
  return Object.entries(windows)
    .filter(([, w]) => Number.isFinite(w?.utilization))
    .map(([window, w]) => ({ window, remaining: 1 - w.utilization, observedAt, source: "claude-rate-limit-event" }));
}

/** Codex CLI の rate_limits（primary=短期枠、secondary=週間枠。used_percent は 0〜100） */
export function fromCodexRateLimits(rateLimits, observedAt) {
  const out = [];
  for (const [key, window] of [["primary", "short"], ["secondary", "weekly"]]) {
    const w = rateLimits?.[key];
    if (w && Number.isFinite(w.used_percent)) {
      out.push({ window, remaining: 1 - w.used_percent / 100, observedAt, source: "codex-cli-session-log" });
    }
  }
  return out;
}

/** 所有者の PC で Codex CLI のセッション記録（~/.codex/sessions）から最新の rate_limits を読む（実機では未確認） */
export function readCodexSessionsDir(dir) {
  const files = [];
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      const s = statSync(p);
      if (s.isDirectory()) walk(p);
      else if (name.endsWith(".jsonl")) files.push({ p, t: s.mtimeMs });
    }
  };
  walk(dir);
  files.sort((a, b) => b.t - a.t);
  // ファイルの更新日時ではなく、残量イベント自体の日時で最新の値を選ぶ（別セッションの新しい値を見落とさない）
  let latest = null;
  for (const { p, t } of files.slice(0, 5)) {
    for (const line of readFileSync(p, "utf8").trim().split("\n")) {
      try {
        const ev = JSON.parse(line);
        const rl = ev?.payload?.rate_limits ?? ev?.rate_limits;
        if (!rl) continue;
        const at = ev.timestamp ?? new Date(t).toISOString();
        if (!latest || Date.parse(at) > Date.parse(latest.at)) latest = { rl, at };
      } catch {
        /* 壊れた行は読み飛ばす */
      }
    }
  }
  if (latest) return fromCodexRateLimits(latest.rl, latest.at);
  return [];
}

// ---------- 記録と引き継ぎ文 ----------

export function handoffText({ expected, branch, base = "origin/main", head, tests, unverified }) {
  return [
    "お風呂クエストの監査をお願いします。あなたは監査担当で、コードは変更しません（AGENTS.md・docs/harness/ROLE_SWITCHING.md 4章）。",
    `- 期待する動作: ${expected}`,
    `- 確認する差分: ブランチ ${branch} の commit ${head}（git diff ${base}...${head}）`,
    `- テスト結果と未確認事項: ${tests} / 未確認: ${unverified || "なし"}`,
    "指摘は「該当箇所・起きる条件・影響・重大度」で返し、最後に AGENTS.md の ohuro-audit ブロック（head は確認した SHA）を付けてください。",
  ].join("\n");
}

export function selectionRecord({ implementer, decision, head, base, launch }) {
  const data = {
    implementer,
    auditor: decision.auditor,
    status: decision.status === "waiting" ? "audit-waiting" : "launched",
    head,
    base,
    launch,
    chain: decision.chain.map(({ name, status, summary }) => ({ name, status, summary })),
  };
  return [
    "## 監査役の選定記録（D-036）",
    `- 監査役: ${decision.auditor ?? "なし（監査待ち）"}`,
    `- 選定理由: ${decision.reason}`,
    `- 対象の差分: \`${base}...${head}\``,
    `- 起動: ${launch}`,
    "- 監査結果: 監査待ち（監査役の結果コメントと Audit Gate で更新）",
    "",
    `<!-- ${RECORD_MARKER} ${JSON.stringify(data)} -->`,
  ].join("\n");
}

// ---------- CLI ----------

function parseArgs(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      const k = argv[i].slice(2);
      a[k] = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
    }
  }
  return a;
}

function ghComment(repo, pr, body) {
  return execFileSync("gh", ["api", `repos/${repo}/issues/${pr}/comments`, "-F", "body=@-", "--jq", ".html_url"], {
    input: body,
    encoding: "utf8",
  }).trim();
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const config = JSON.parse(readFileSync(args.config ?? ".github/auditor-selection.json", "utf8"));
  const quota = args.quota ? JSON.parse(readFileSync(args.quota, "utf8")) : {};
  if (args["codex-sessions"]) quota.codex = [...(quota.codex ?? []), ...readCodexSessionsDir(args["codex-sessions"])];
  const implementer = args.implementer ?? "claude";
  const tried = args.tried ? String(args.tried).split(",") : [];
  const decision = tried.length
    ? handoffAfterLimit({ implementer, quota, config, tried })
    : selectAuditor({ implementer, quota, config });
  const launchMode = decision.auditor ? config.launch?.[decision.auditor] : "none";
  const base = args.base ?? "origin/main";
  const handoff = handoffText({
    base,
    expected: args.expected ?? "PR 本文の受け入れ条件のとおり",
    branch: args.branch ?? "(ブランチ)",
    head: args.head ?? "(SHA)",
    tests: args.tests ?? "PR 本文の「実行したコマンドと結果」のとおり",
    unverified: args.unverified,
  });
  const out = { implementer, ...decision, launch: launchMode, handoff };

  if (args.post && args.pr && args.repo) {
    const record = selectionRecord({ implementer, decision, head: args.head, base, launch: launchMode });
    const footer = `\n\n---\n${args.footer ?? "_Generated by [Claude Code](https://claude.ai/code)_"}`;
    out.recordUrl = ghComment(args.repo, args.pr, record + footer);
    if (decision.auditor === "codex" && launchMode === "github-comment") {
      out.launchUrl = ghComment(args.repo, args.pr, `@codex review\n\n${handoff}${footer}`);
    }
  }
  console.log(JSON.stringify(out, null, 2));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
