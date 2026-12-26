#!/usr/bin/env node
// AI の担当（実装・監査）の自動選定と引き継ぎ（D-040・提案）。
// 判定はすべて通常のプログラム（純関数）で行い、AI を起動しない。設定の正本は .github/agent-routing.json。
//
// - 実装担当: 設定の順（Claude Code → Codex → Gemini）で、残量が minRemaining（仮 30%）以上と確認できた最初の候補
// - 監査担当: 実装担当ごとの候補順で、残量が minRemaining（仮 10%）以上の候補。実装に関わった AI は監査しない
// - 残量が不明な候補は、確認できた候補より後ろに回す（実装は既定で選ばない・監査は設定で選べる）
// - 従量課金の鍵（環境変数）がある候補は選ばない（有料 API への自動移行の防止。値は読まない・表示しない）
// - 修正は最大 maxFixRounds 回。超えたら所有者に報告する
//
// 使い方は docs/harness/AGENT_ROUTING.md。秘密情報は扱わない・出力しない。

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, openSync, closeSync, readFileSync, rmSync, writeFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  assessSnapshot,
  fetchAgyUsage,
  fetchCodexAppServer,
  fromClaudeRateLimitEvent,
  fromClaudeStatusline,
  latestClaudeRateLimitEvent,
} from "./agent-quota.mjs";
import { scanText } from "./secret-scan.mjs";

export const AGENTS = ["claude", "codex", "gemini"];
export const STATE_MARKER = "ohuro-route";
const pct = (r) => (r === null || r === undefined ? "不明" : `${Math.round(r * 100)}%`);

// ---------- 候補の評価と選定 ----------

/** 従量課金に移る恐れのある環境変数のうち、設定されているものの名前（値は見ない） */
export function billingBlockers(agentCfg, env = process.env) {
  return (agentCfg?.billingEnvVars ?? []).filter((k) => Object.prototype.hasOwnProperty.call(env, k) && env[k] !== "");
}

function rankCandidates(order, { assessments, minRemaining, allowUnknown, config, env }) {
  const chain = order.map((name) => {
    const a = assessments?.[name] ?? { status: "unknown", remaining: null, resetsAt: null, notes: ["残量の情報なし"] };
    const blockers = billingBlockers(config.agents?.[name], env);
    let verdict;
    if (blockers.length) verdict = "blocked";
    else if (a.status === "known") verdict = a.remaining >= minRemaining ? "eligible" : "low";
    else verdict = allowUnknown ? "unknown-allowed" : "unknown";
    return { name, verdict, remaining: a.remaining === null || a.remaining === undefined ? null : Math.round(a.remaining * 1e4) / 1e4, resetsAt: a.resetsAt ?? null, blockers, notes: a.notes ?? [] };
  });
  const pick = chain.find((c) => c.verdict === "eligible") ?? chain.find((c) => c.verdict === "unknown-allowed") ?? null;
  return { chain, pick };
}

function describe(chain, minRemaining) {
  return chain
    .map((c) => {
      if (c.verdict === "blocked") return `${c.name}: 従量課金の鍵（${c.blockers.join("・")}）が設定されているため不可`;
      if (c.verdict === "low") return `${c.name}: 残り ${pct(c.remaining)}（基準 ${pct(minRemaining)} 未満）`;
      if (c.verdict === "eligible") return `${c.name}: 残り ${pct(c.remaining)}`;
      return `${c.name}: 残量不明${c.verdict === "unknown-allowed" ? "（設定により候補）" : "（選ばない）"}`;
    })
    .join("、");
}

function earliestReset(chain) {
  return chain.map((c) => c.resetsAt).filter(Boolean).sort()[0] ?? null;
}

/**
 * 実装担当を選ぶ。
 * @returns {{agent: string|null, status: "selected"|"waiting", reason: string, chain: object[], retryAfter: string|null}}
 */
export function selectImplementer({ assessments, config, exclude = [], prefer = [], env = process.env }) {
  const cfg = config.implementer;
  const order = [...new Set([...prefer, ...cfg.order])].filter((a) => !exclude.includes(a));
  const { chain, pick } = rankCandidates(order, { assessments, minRemaining: cfg.minRemaining, allowUnknown: cfg.allowUnknown, config, env });
  const detail = describe(chain, cfg.minRemaining);
  if (pick) {
    const why = pick.verdict === "eligible" ? "残量を確認" : "確認できた候補がないため、残量不明のまま設定により選択";
    return { agent: pick.name, status: "selected", reason: `${pick.name}（${why}）。${detail}`, chain, retryAfter: null };
  }
  const retryAfter = earliestReset(chain);
  return {
    agent: null,
    status: "waiting",
    reason: `基準を満たす実装担当がいないため新規実装を待機。${detail}${retryAfter ? `。最も早いリセット: ${retryAfter}` : ""}`,
    chain,
    retryAfter,
  };
}

/**
 * 監査担当を選ぶ。implementers（このタスクの実装・修正に関わったすべての AI）は候補から外す（自己監査の禁止）。
 * 候補順は「最初の実装担当」の設定を使う。
 */
/** ブランチに当てはまる監査の規則（Audit Gate が信頼する監査担当。D-039）。最初に前方一致したもの */
export function branchRule(branch, config) {
  return (config.auditor.branchRules ?? []).find((r) => String(branch ?? "").startsWith(r.prefix)) ?? null;
}

/** 実装担当とブランチの接頭辞が合っているか（Audit Gate の信頼境界はブランチ名で決まるため） */
export function branchMatches(agent, branch, config) {
  const prefix = config.agents?.[agent]?.branchPrefix;
  return !prefix || String(branch ?? "").startsWith(prefix);
}

export function selectAuditor({ implementers, assessments, config, exclude = [], env = process.env, branch }) {
  const cfg = config.auditor;
  const lead = implementers[0];
  const base = cfg.chains?.[lead];
  if (!Array.isArray(base)) throw new Error(`実装担当 ${lead} の監査の候補順が設定にありません`);
  const rule = branchRule(branch, config);
  // only の規則があるブランチ（codex/）では、Audit Gate が信頼する監査担当以外を候補にしない
  const order = base.filter(
    (a) => !implementers.includes(a) && !exclude.includes(a) && !(rule?.only && !rule.gateTrusts.includes(a)),
  );
  const { chain, pick } = rankCandidates(order, { assessments, minRemaining: cfg.minRemaining, allowUnknown: cfg.allowUnknown, config, env });
  const detail = describe(chain, cfg.minRemaining) || "候補なし（実装に関わった AI を除いた結果）";
  if (pick) {
    const why = pick.verdict === "eligible" ? "残量を確認" : "確認できた候補がないため、残量不明のまま設定により選択";
    const gateTrusted = !rule || rule.gateTrusts.includes(pick.name);
    const gateNote = gateTrusted
      ? ""
      : ` Audit Gate はこのブランチで ${rule.gateTrusts.join("・")} の監査だけを信頼するため、結果を所有者が確かめて audit:human-override を判断する。`;
    return { agent: pick.name, status: "selected", reason: `${pick.name}（${why}）。${detail}${gateNote}`, chain, retryAfter: null, gateTrusted };
  }
  const retryAfter = earliestReset(chain);
  return { agent: null, status: "waiting", reason: `監査担当がいないため監査待ち。${detail}`, chain, retryAfter };
}

/** AI の応答が利用上限による中断かを判定する（文言は設定の正規表現。各サービスの実際の文言は未確認） */
export function isLimitMessage(text, config) {
  return new RegExp(config.limitMessagePattern ?? "usage limit", "i").test(String(text ?? ""));
}

// ---------- タスクの状態遷移 ----------

export const STATUS_LABEL = {
  implementing: "実装中",
  "implementer-waiting": "人の判断待ち",
  fixing: "修正中",
  auditing: "監査待ち",
  "audit-waiting": "監査待ち",
  "ready-for-human": "人の判断待ち",
  "needs-human": "人の判断待ち",
};

export function newState({ task, branch, base = "origin/main", issue = null, pr = null, now }) {
  return {
    v: 1,
    task,
    branch,
    base,
    issue,
    pr,
    status: "new",
    phase: "implement",
    implementer: null,
    implementers: [],
    auditor: null,
    fixRounds: 0,
    auditRounds: 0,
    implHandoffs: 0,
    auditHandoffs: 0,
    lastAudit: null,
    limitedAt: {},
    waitingReason: null,
    updatedAt: now,
  };
}

/** 利用上限に達した後、それより新しい残量をまだ取得していない AI（古い情報で選び直さない） */
export function stillLimited(state, assessments) {
  return Object.entries(state.limitedAt ?? {})
    .filter(([a, at]) => {
      // 解除は「上限に達した後に取得した、有効な（known）残量」があるときだけ。
      // 取得失敗・古い・リセット済みで unknown の情報では解除しない（推測で選び直さない）
      const a2 = assessments?.[a];
      const seen = Date.parse(a2?.observedAt ?? "");
      return !(a2?.status === "known" && Number.isFinite(seen) && seen > Date.parse(at));
    })
    .map(([a]) => a);
}

const clone = (s) => JSON.parse(JSON.stringify(s));

/** 監査の指摘の件数を 0 以上の整数として読む。省略は 0。数値以外・負数・小数は拒否する（0 件と取り違えない） */
function auditCount(v, name) {
  if (v === undefined || v === null) return 0;
  if (typeof v === "number" && Number.isInteger(v) && v >= 0) return v;
  if (typeof v === "string" && /^\d+$/.test(v.trim())) return Number(v.trim());
  throw new Error(`監査の件数 ${name} は 0 以上の整数で指定してください（指定: ${String(v).slice(0, 20)}）`);
}

/** CLI の audit-result 用。critical・high・medium の 3 つをすべて必須にし、数値以外は拒否する */
export function parseAuditCounts(args) {
  const out = {};
  for (const k of ["critical", "high", "medium"]) {
    if (args[k] === undefined) throw new Error(`audit-result には --critical・--high・--medium の 3 つの件数がすべて必要です（${k} がありません。0 件なら 0 と指定）`);
    out[k] = auditCount(args[k], k);
  }
  return out;
}

function assignImplementer(s, sel, phase) {
  if (sel.agent) {
    s.implementer = sel.agent;
    if (!s.implementers.includes(sel.agent)) s.implementers.push(sel.agent);
    s.status = phase === "fix" ? "fixing" : "implementing";
    s.waitingReason = null;
    return { type: "launch-implementer", agent: sel.agent, reason: sel.reason };
  }
  s.status = "implementer-waiting";
  s.waitingReason = sel.reason;
  return { type: "wait", agent: null, reason: sel.reason, retryAfter: sel.retryAfter };
}

function assignAuditor(s, sel) {
  if (sel.agent) {
    s.auditor = sel.agent;
    s.status = "auditing";
    s.waitingReason = null;
    return { type: "launch-auditor", agent: sel.agent, reason: sel.reason, gateTrusted: sel.gateTrusted };
  }
  s.auditor = null;
  s.status = "audit-waiting";
  s.waitingReason = sel.reason;
  return { type: "wait", agent: null, reason: sel.reason, retryAfter: sel.retryAfter };
}

/**
 * 状態遷移（純関数）。event.type:
 *   start / impl-limit / impl-done / audit-limit / audit-result{critical,high,medium} / fix-done / retry
 * @returns {{state: object, action: {type: string, agent: string|null, reason: string}}}
 */
export function transition(state, event, { assessments, config, env = process.env, now = new Date().toISOString() }) {
  const s = clone(state);
  s.updatedAt = now;
  const L = config.limits;
  const ctx = { assessments, config, env };
  s.limitedAt ??= {};
  const limited = () => stillLimited(s, assessments);
  const fail = (msg) => {
    throw new Error(`状態 ${state.status} ではイベント ${event.type} を受け付けません。${msg ?? ""}`);
  };
  let action;
  switch (event.type) {
    case "start":
      if (state.status !== "new") fail("同じブランチのタスクがすでにあります（二重起動の防止）");
      action = assignImplementer(s, selectImplementer(ctx), "implement");
      break;
    case "impl-limit": {
      if (!["implementing", "fixing"].includes(state.status)) fail();
      s.implHandoffs += 1;
      s.limitedAt[state.implementer] = now;
      if (s.implHandoffs > L.maxImplementerHandoffs) {
        s.status = "needs-human";
        s.waitingReason = `実装担当の交代が上限（${L.maxImplementerHandoffs} 回）に達した`;
        action = { type: "report-human", agent: null, reason: s.waitingReason };
        break;
      }
      // 上限に達した担当は今回の選定から外す（残量の情報が古い場合でも同じ担当に戻さない）
      // 修正中の交代では、現在の監査担当も外す（自己監査の防止）
      const exclude = [...limited(), ...(state.phase === "fix" && state.auditor ? [state.auditor] : [])];
      action = assignImplementer(s, selectImplementer({ ...ctx, exclude }), state.phase);
      action.reason = `${state.implementer} が利用上限に達したため引き継ぎ。${action.reason}`;
      break;
    }
    case "impl-done":
    case "fix-done":
      if (!["implementing", "fixing"].includes(state.status)) fail();
      s.phase = "audit";
      action = assignAuditor(s, selectAuditor({ ...ctx, implementers: s.implementers, exclude: limited(), branch: s.branch }));
      break;
    case "audit-limit": {
      if (state.status !== "auditing") fail();
      s.auditHandoffs += 1;
      s.limitedAt[state.auditor] = now;
      if (s.auditHandoffs > L.maxAuditorHandoffs) {
        s.auditor = null;
        s.status = "audit-waiting";
        s.waitingReason = `監査担当の交代が上限（${L.maxAuditorHandoffs} 回）に達したため監査待ち`;
        action = { type: "wait", agent: null, reason: s.waitingReason };
        break;
      }
      action = assignAuditor(s, selectAuditor({ ...ctx, implementers: s.implementers, exclude: limited(), branch: s.branch }));
      action.reason = `${state.auditor} が利用上限に達したため引き継ぎ。${action.reason}`;
      break;
    }
    case "audit-result": {
      if (state.status !== "auditing") fail();
      const n = (k) => auditCount(event[k], k);
      s.auditRounds += 1;
      s.lastAudit = { auditor: state.auditor, critical: n("critical"), high: n("high"), medium: n("medium"), at: now };
      if (n("critical") + n("high") === 0) {
        s.status = "ready-for-human";
        s.phase = "done";
        s.waitingReason =
          n("medium") > 0
            ? "重大な指摘なし。Medium の扱いとマージは所有者が判断（AGENTS.md）"
            : "重大な指摘なし。CI・PR Guard・Audit Gate を確かめてマージを所有者に依頼";
        action = { type: "report-human", agent: null, reason: s.waitingReason };
        break;
      }
      if (s.fixRounds >= L.maxFixRounds) {
        s.status = "needs-human";
        s.waitingReason = `自動修正が上限（${L.maxFixRounds} 回）に達しても重大な指摘が残った（Critical ${n("critical")}・High ${n("high")}）`;
        action = { type: "report-human", agent: null, reason: s.waitingReason };
        break;
      }
      s.fixRounds += 1;
      s.phase = "fix";
      // 実装担当へ戻す。使えなければ次の実装候補（今回の監査担当は除く）
      action = assignImplementer(s, selectImplementer({ ...ctx, prefer: [state.implementer], exclude: [state.auditor, ...limited()] }), "fix");
      break;
    }
    case "retry":
      if (state.status === "implementer-waiting") {
        const exclude = [...limited(), ...(state.phase === "fix" && state.lastAudit ? [state.lastAudit.auditor] : [])];
        action = assignImplementer(s, selectImplementer({ ...ctx, exclude, prefer: state.implementer ? [state.implementer] : [] }), state.phase);
      } else if (state.status === "audit-waiting") {
        s.auditHandoffs = 0;
        action = assignAuditor(s, selectAuditor({ ...ctx, implementers: s.implementers, exclude: limited(), branch: s.branch }));
      } else fail("待機中のタスクだけ再選定できます");
      break;
    default:
      throw new Error(`不明なイベント: ${event.type}`);
  }
  // 最初の実装担当はブランチの接頭辞と合わせる（Audit Gate の信頼境界がブランチ名で決まるため。D-039）。
  // 合わなければ状態を保存させず止める。途中の引き継ぎでは既存のブランチと PR をそのまま使う
  if (action.type === "launch-implementer" && state.implementers.length === 0 && !branchMatches(action.agent, s.branch, config)) {
    const prefix = config.agents[action.agent].branchPrefix;
    const rest = String(s.branch ?? "").replace(/^[^/]+\//, "");
    throw new Error(
      `実装担当 ${action.agent} のブランチは ${prefix} で始める必要があります（指定: ${s.branch}）。` +
        `--slug ${rest || "<説明>"} で始めるか、--branch ${prefix}${rest || "<説明>"} で start し直してください`,
    );
  }
  return { state: s, action };
}

// ---------- 同時編集の防止 ----------

/** 自分の変更ファイルと、ほかの作業中の PR の変更ファイルの重なり */
export function findOverlaps(myFiles, prs, myBranch) {
  const mine = new Set(myFiles);
  return prs
    .filter((p) => p.branch !== myBranch)
    .map((p) => ({ number: p.number, branch: p.branch, files: p.files.filter((f) => mine.has(f)) }))
    .filter((p) => p.files.length > 0);
}

/** ローカルの実行ロック（同じ作業ツリーでのルーターの二重起動を防ぐ）。古いロックは ttl 経過で取り直す */
export function acquireLock(path, { ttlMinutes = 30, now = Date.now(), owner = "agent-router" } = {}) {
  mkdirSync(dirname(path), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(path, "wx");
      writeFileSync(fd, JSON.stringify({ owner, pid: process.pid, at: new Date(now).toISOString() }));
      closeSync(fd);
      return { ok: true };
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
      let at = NaN;
      try {
        at = Date.parse(JSON.parse(readFileSync(path, "utf8")).at);
      } catch {
        at = statSync(path).mtimeMs;
      }
      if (Number.isFinite(at) && now - at > ttlMinutes * 60000 && attempt === 0) {
        rmSync(path, { force: true });
        continue;
      }
      return { ok: false, reason: "ほかの担当の選定・引き継ぎが実行中です（二重起動の防止）。終わってから再実行してください" };
    }
  }
  return { ok: false, reason: "ロックを取得できません" };
}

export function releaseLock(path) {
  rmSync(path, { force: true });
}

// ---------- 引き継ぎの記録と依頼文 ----------

export const slug = (branch) => String(branch).replace(/\//g, "--").replace(/[^\w.-]/g, "-");
const cut = (s, n) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

/**
 * 引き継ぎファイル（docs/state/handoff/<ブランチ>.md。Issue #122 の書式）を作る。
 * 会話の履歴は含めない。目的・完了・未完了・変更ファイル・テスト結果・次の作業だけ。
 */
export function renderHandoff(state, { done, remaining, tests, next, files = [], config, now }) {
  const L = config.limits;
  const label = (a) => config.agents?.[a]?.label ?? a;
  const shown = files.slice(0, L.maxChangedFilesInHandoff);
  const more = files.length - shown.length;
  const { v, task, branch, base, issue, pr, status, phase, implementer, implementers, auditor, fixRounds, auditRounds, implHandoffs, auditHandoffs, lastAudit, limitedAt } = state;
  const compact = { v, task: cut(task, 120), branch, base, issue, pr, status, phase, implementer, implementers, auditor, fixRounds, auditRounds, implHandoffs, auditHandoffs, lastAudit, limitedAt };
  const lines = [
    `# 引き継ぎ: ${branch}`,
    `- Issue: ${issue ? `#${issue}` : "未設定"} / PR: ${pr ? `#${pr}` : "未作成"}`,
    `- 更新: ${now.slice(0, 16).replace("T", " ")}（UTC）`,
    `- 状態: ${STATUS_LABEL[status] ?? "人の判断待ち"}`,
    "## 今わかっていること（事実）",
    `- 目的: ${cut(task, 200)}`,
    `- 担当: 実装 ${implementer ? label(implementer) : "未定"}（関わった AI: ${implementers.map(label).join("・") || "なし"}）/ 監査 ${auditor ? label(auditor) : "未定"}`,
    `- 修正 ${fixRounds}/${L.maxFixRounds} 回・監査 ${auditRounds} 回・実装の交代 ${implHandoffs} 回`,
    `- 完了した作業: ${cut(done, 300) || "未記入"}`,
    `- テスト結果: ${cut(tests, L.maxTestSummaryChars) || "未実施"}`,
    `- 変更ファイル（${files.length} 件）: ${shown.join(", ") || "なし"}${more > 0 ? ` ほか ${more} 件` : ""}`,
    "## 次にやること",
    `1. ${cut(next, 300) || "未記入"}`,
    `- 未完了の作業: ${cut(remaining, 300) || "未記入"}`,
    "## 待っていること",
    `- ${state.waitingReason ? cut(state.waitingReason, 300) : "なし"}`,
    "## 未解決・推測",
    "- なし（推測は書かない。必要なら事実と分けて追記）",
    "## 参照する決定",
    "- D-040",
    `<!-- ${STATE_MARKER} ${JSON.stringify(compact)} -->`,
  ];
  return `${lines.join("\n")}\n`;
}

export function parseHandoffState(text) {
  const m = String(text ?? "").match(new RegExp(`<!-- ${STATE_MARKER} (\\{.*\\}) -->`));
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

/** 実装担当への依頼文（最小限。リポジトリ全体を読ませない） */
export function implementPrompt(state, handoffPath, config) {
  const who = config.agents?.[state.implementer]?.label ?? state.implementer;
  return [
    `お風呂クエストの${state.phase === "fix" ? "監査指摘の修正" : "実装"}をお願いします（担当: ${who}）。`,
    "- 規約: CLAUDE.md（2・3 章の承認範囲と禁止事項はすべての AI に適用）。Codex・Gemini は AGENTS.md の「実装の担当」も読む",
    `- 作業ブランチ: ${state.branch}（このブランチはあなただけが編集する。ほかのブランチ・main には push しない）`,
    `- まず ${handoffPath} だけを読み、そこに書かれたファイルと git diff ${state.base}...HEAD を中心に作業する。リポジトリ全体は読まない`,
    "- ログは末尾だけを見る（例: npm run verify 2>&1 | tail -n 80）",
    "- 区切りごとに npm run verify を実行し、結果を引き継ぎファイルに要約する",
    "- 利用上限に達しそうなら、作業を止めて `node scripts/harness/agent-router.mjs event impl-limit` で引き継ぐ",
    "- 本番反映・課金・破壊的な操作・仕様の確定はしない（所有者の承認が必要）",
    "- 使ったモデル名を PR 本文に書く（Antigravity は残りの利用量が多いモデルを選ぶ。D-039）",
  ].join("\n");
}

/** 監査担当への依頼文（読み取り専用・差分中心） */
export function auditPrompt(state, { head = "HEAD", files = [] } = {}) {
  return [
    "お風呂クエストの独立監査をお願いします。あなたは監査担当で、コードを変更・commit・push しません（AGENTS.md）。",
    `- 対象: ブランチ ${state.branch} の ${head}。まず git diff --stat ${state.base}...${head}、次に変更ファイルごとの差分だけを読む`,
    `- 変更ファイル: ${files.slice(0, 30).join(", ") || "（git diff --name-only で確認）"}`,
    "- 差分の理解に必要な範囲だけ周辺のコードと仕様文書を読む。リポジトリ全体・巨大なログは読まない",
    `- 目的と受け入れ条件: docs/state/handoff/${slug(state.branch)}.md と PR 本文（説明は根拠にせず、差分とテストで確かめる）`,
    "- 結果は AGENTS.md の報告書式で、最後に ohuro-audit ブロック（head は確認した SHA）を付ける",
    "- 使ったモデル名を結果に書く（Antigravity は残りの利用量が多いモデルを選ぶ。D-039）",
  ].join("\n");
}

// ---------- CLI ----------

const ROOT = process.cwd();
const RUNTIME = join(ROOT, ".agent-router");
const quotaPath = (a) => join(RUNTIME, "quota", `${a}.json`);
const statePath = (b) => join(RUNTIME, "tasks", `${slug(b)}.json`);
const handoffPath = (b) => join("docs", "state", "handoff", `${slug(b)}.md`);

function parseArgs(argv) {
  const a = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      const k = argv[i].slice(2);
      a[k] = argv[i + 1] !== undefined && !argv[i + 1].startsWith("--") ? argv[++i] : true;
    } else a._.push(argv[i]);
  }
  return a;
}

function readJson(p) {
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null;
}

function writeJson(p, v) {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, `${JSON.stringify(v, null, 2)}\n`);
}

function loadAssessments(config, now = Date.now()) {
  const out = {};
  for (const a of AGENTS) {
    out[a] = assessSnapshot(readJson(quotaPath(a)), {
      maxAgeMinutes: config.quota.maxAgeMinutes,
      now,
      model: config.agents?.[a]?.model,
    });
  }
  return out;
}

async function readStdin() {
  let data = "";
  for await (const c of process.stdin) data += c;
  return data;
}

async function fetchQuota(agent, args, config) {
  const timeoutMs = config.quota.fetchTimeoutSeconds * 1000;
  const failed = (source, note) => ({ agent, source, observedAt: new Date().toISOString(), windows: [], error: note });
  if (agent === "claude") {
    if (args["event-file"]) {
      const ev = latestClaudeRateLimitEvent(JSON.parse(readFileSync(args["event-file"], "utf8")));
      return ev ? fromClaudeRateLimitEvent(ev) : failed("claude-session-rate-limit-event", "残量のイベントなし");
    }
    if (args.statusline) return fromClaudeStatusline(JSON.parse(await readStdin()));
    return failed("claude", "取得元の指定なし（--event-file または --statusline）");
  }
  if (agent === "codex") return (await fetchCodexAppServer({ timeoutMs })) ?? failed("codex-app-server", "未導入・未ログイン・時間切れ・形式違いのいずれか");
  if (agent === "gemini") {
    const snap = await fetchAgyUsage({ timeoutMs, modelPattern: config.agents.gemini.modelPattern });
    return snap ?? failed("antigravity-cli-usage", "未導入・未ログイン・時間切れ・書式を読めないのいずれか");
  }
  throw new Error(`不明な AI: ${agent}`);
}

/**
 * `select auditor` の対象ブランチ。--branch がなければ現在のブランチ（ほかのコマンドと同じ）。
 * どちらも決められないときは止める（ブランチが違うと Audit Gate の信頼する監査担当が変わるため、黙って既定の規則にしない）
 */
export function auditBranch(args, currentBranch = () => git(["rev-parse", "--abbrev-ref", "HEAD"])) {
  const branch = typeof args.branch === "string" ? args.branch : currentBranch();
  if (!branch || branch === "HEAD") throw new Error("監査担当の選定には対象のブランチが必要です（--branch <ブランチ>。現在のブランチを判定できませんでした）");
  return branch;
}

function git(args) {
  try {
    // 先頭の空白は git status --porcelain の列の一部なので削らない（末尾の改行だけ除く）
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).replace(/[\r\n]+$/, "");
  } catch {
    return "";
  }
}

/** git を実行する。失敗したら空にせずエラーにする（変更ファイルを取りこぼして引き継ぎ・重なり検査が空になるのを防ぐ） */
function gitStrict(args) {
  try {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 16 * 1024 * 1024 });
  } catch (err) {
    throw new Error(`git ${args.join(" ")} に失敗しました: ${String(err.stderr || err.message).trim().slice(0, 200)}`);
  }
}

/** `git diff --name-only -z` の出力から、ファイル名の一覧を作る */
export function parseNameOnlyZ(out) {
  return String(out ?? "").split("\0").filter(Boolean);
}

/**
 * `git status --porcelain -z` の出力から、変更のあったファイル名（名前の変更・コピーは前後の両方）の一覧を作る。
 * -z ではパスが引用されず、改行・空白・日本語を含む名前もそのまま読める
 */
export function parsePorcelainZ(out) {
  const parts = String(out ?? "").split("\0");
  const files = [];
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i];
    if (e.length < 4) continue;
    files.push(e.slice(3));
    if (/[RC]/.test(e.slice(0, 2)) && parts[i + 1]) files.push(parts[++i]); // R/C は次の要素が元の名前
  }
  return files;
}

function changedFiles(base) {
  const committed = parseNameOnlyZ(gitStrict(["-c", "core.quotepath=false", "diff", "--name-only", "-z", `${base}...HEAD`]));
  // --untracked-files=all で、未追跡のディレクトリの中のファイルも 1 つずつ数える
  const working = parsePorcelainZ(gitStrict(["-c", "core.quotepath=false", "status", "--porcelain", "-z", "--untracked-files=all"]));
  return [...new Set([...committed, ...working].filter((f) => f && !f.startsWith(".agent-router/")))].sort();
}

function openPrFiles(repo) {
  const prs = JSON.parse(execFileSync("gh", ["api", `repos/${repo}/pulls?state=open&per_page=100`], { encoding: "utf8" }));
  return prs.map((p) => ({
    number: p.number,
    branch: p.head.ref,
    files: JSON.parse(execFileSync("gh", ["api", `repos/${repo}/pulls/${p.number}/files?per_page=100`, "--jq", "[.[].filename]"], { encoding: "utf8" })),
  }));
}

function saveState(state, args, config) {
  const files = changedFiles(state.base);
  const info = {
    done: args.done ?? state.handoffInfo?.done,
    remaining: args.remaining ?? state.handoffInfo?.remaining,
    tests: args.tests ?? state.handoffInfo?.tests,
    next: args.next ?? state.handoffInfo?.next,
  };
  const text = renderHandoff(state, { ...info, files, config, now: state.updatedAt });
  // 秘密情報の検査を先に行い、通ったときだけ状態と引き継ぎの両方を書く。
  // 引き継ぎ文は切り詰めた後の文字列なので、git 管理外の状態の JSON（.agent-router/tasks/*.json。引数の全文が残る）も検査する。
  // 利用者の入力に secret-scan:allow を書いても検査を迂回できないよう、その印は取り除いて検査する
  const scan = (t, label) => scanText(t.replaceAll("secret-scan:allow", ""), label).map((f) => `${label}:${f.rule}`);
  const findings = [...scan(text, "handoff"), ...scan(JSON.stringify({ ...state, handoffInfo: info }, null, 2), "state")];
  if (findings.length) throw new Error(`引き継ぎ・状態に秘密情報らしき文字列（${findings.join(",")}）があるため書き出しを中止しました`);
  state.handoffInfo = info;
  writeJson(statePath(state.branch), state);
  mkdirSync(dirname(handoffPath(state.branch)), { recursive: true });
  writeFileSync(handoffPath(state.branch), text);
  return files;
}

function loadState(branch) {
  return readJson(statePath(branch)) ?? (existsSync(handoffPath(branch)) ? parseHandoffState(readFileSync(handoffPath(branch), "utf8")) : null);
}

function ghComment(repo, pr, body) {
  return execFileSync("gh", ["api", `repos/${repo}/issues/${pr}/comments`, "-F", "body=@-", "--jq", ".html_url"], { input: body, encoding: "utf8" }).trim();
}

function launchInfo(state, action, config, files, args) {
  if (action.type === "launch-implementer") {
    return { mode: config.agents[action.agent].launch.implement, prompt: implementPrompt(state, handoffPath(state.branch), config) };
  }
  if (action.type === "launch-auditor") {
    const mode = config.agents[action.agent].launch.audit;
    const prompt = auditPrompt(state, { head: args.head ?? git(["rev-parse", "--short", "HEAD"]), files });
    const out = { mode, prompt };
    if (mode === "github-comment" && args.post && args.repo && args.pr) {
      const footer = "\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_";
      out.commentUrl = ghComment(args.repo, args.pr, `@codex review\n\n${prompt}${footer}`);
    }
    return out;
  }
  return null;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const [cmd, sub] = args._;
  const config = JSON.parse(readFileSync(args.config ?? ".github/agent-routing.json", "utf8"));

  if (cmd === "statusline") {
    // Claude Code の statusLine から呼ぶ（任意設定）。残量を保存し、短い表示だけを返す
    const snap = fromClaudeStatusline(JSON.parse(await readStdin()));
    if (snap.windows.length) writeJson(quotaPath("claude"), snap);
    const a = assessSnapshot(snap, { maxAgeMinutes: config.quota.maxAgeMinutes, model: config.agents.claude.model });
    console.log(`Claude 残り ${pct(a.remaining)}`);
    return;
  }
  if (cmd === "quota") {
    const targets = sub === "all" || !sub ? AGENTS.filter((a) => a !== "claude" || args["event-file"] || args.statusline) : [sub];
    for (const a of targets) {
      const snap = await fetchQuota(a, args, config);
      writeJson(quotaPath(a), snap);
    }
  }
  if (cmd === "quota" || cmd === "status") {
    const as = loadAssessments(config);
    const rows = AGENTS.map((a) => ({
      agent: a,
      status: as[a].status,
      remaining: pct(as[a].remaining),
      window: as[a].window ?? "-",
      observedAt: as[a].observedAt ?? "-",
      resetsAt: as[a].resetsAt ?? "-",
      source: as[a].source ?? "-",
      notes: as[a].notes.join(" / "),
    }));
    console.log(JSON.stringify(rows, null, 2));
    return;
  }
  if (cmd === "select") {
    const assessments = loadAssessments(config);
    const r =
      sub === "auditor"
        ? selectAuditor({ implementers: String(args.implementers ?? args.implementer ?? "claude").split(","), assessments, config, branch: auditBranch(args) })
        : selectImplementer({ assessments, config });
    console.log(JSON.stringify(r, null, 2));
    return;
  }
  if (cmd === "overlap") {
    const branch = args.branch ?? git(["rev-parse", "--abbrev-ref", "HEAD"]);
    const files = args.files ? String(args.files).split(",") : changedFiles(args.base ?? "origin/main");
    const overlaps = findOverlaps(files, openPrFiles(args.repo), branch);
    console.log(JSON.stringify(overlaps, null, 2));
    if (overlaps.length) process.exitCode = 2;
    return;
  }
  if (cmd === "start" || cmd === "event" || cmd === "show") {
    let branch = args.branch;
    if (!branch && cmd === "start" && args.slug) {
      // 選ばれる実装担当の接頭辞でブランチ名を作る（待機なら実装の第 1 候補の接頭辞。再選定で別の担当になれば start し直す）
      const sel = selectImplementer({ assessments: loadAssessments(config), config });
      const agent = sel.agent ?? config.implementer.order[0];
      branch = `${config.agents[agent].branchPrefix}${args.slug}`;
    }
    branch ??= git(["rev-parse", "--abbrev-ref", "HEAD"]);
    if (cmd === "show") {
      console.log(JSON.stringify(loadState(branch), null, 2));
      return;
    }
    const lockPath = join(RUNTIME, "lock");
    const lock = acquireLock(lockPath, { ttlMinutes: config.limits.lockTtlMinutes });
    if (!lock.ok) {
      console.error(lock.reason);
      process.exit(3);
    }
    try {
      const now = new Date().toISOString();
      let state;
      let event;
      if (cmd === "start") {
        if (!args.task) throw new Error("--task（タスクの目的）が必要です");
        const existing = loadState(branch);
        if (existing && !["ready-for-human"].includes(existing.status)) {
          throw new Error(`ブランチ ${branch} のタスクは ${existing.status}（担当 ${existing.implementer ?? "なし"}）です。二重起動はできません`);
        }
        if (args.repo && !args["skip-overlap"]) {
          const files = args.files ? String(args.files).split(",") : changedFiles(args.base ?? "origin/main");
          const overlaps = findOverlaps(files, openPrFiles(args.repo), branch);
          if (overlaps.length) {
            console.log(JSON.stringify({ blocked: "同じファイルを変更中の PR があります", overlaps }, null, 2));
            process.exitCode = 2;
            return;
          }
        }
        state = newState({ task: args.task, branch, base: args.base, issue: args.issue ?? null, pr: args.pr ?? null, now });
        event = { type: "start" };
      } else {
        state = loadState(branch);
        if (!state) throw new Error(`ブランチ ${branch} のタスクがありません（start で作成）`);
        if (args.pr) state.pr = args.pr;
        event = { type: sub, ...(sub === "audit-result" ? parseAuditCounts(args) : {}) };
      }
      const { state: next, action } = transition(state, event, { assessments: loadAssessments(config), config, now });
      const files = saveState(next, args, config);
      const launch = launchInfo(next, action, config, files, args);
      console.log(JSON.stringify({ status: next.status, action, launch, handoff: handoffPath(branch) }, null, 2));
    } finally {
      releaseLock(lockPath);
    }
    return;
  }
  console.log(
    "使い方: node scripts/harness/agent-router.mjs <status|quota [claude|codex|gemini|all]|select [implementer|auditor]|start|event <impl-limit|impl-done|audit-limit|audit-result|fix-done|retry>|show|overlap|statusline>\n詳しくは docs/harness/AGENT_ROUTING.md",
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
