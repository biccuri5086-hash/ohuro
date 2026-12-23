// AI の担当の自動選定（D-040）のテスト。すべて模擬データ（本物の AI・サービスには接続しない）。
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  assessSnapshot,
  fetchCodexAppServer,
  fromClaudeRateLimitEvent,
  fromClaudeStatusline,
  fromCodexRateLimits,
  latestClaudeRateLimitEvent,
  parseAgyUsage,
} from "../../scripts/harness/agent-quota.mjs";
import {
  acquireLock,
  billingBlockers,
  branchMatches,
  findOverlaps,
  isLimitMessage,
  newState,
  parseHandoffState,
  releaseLock,
  renderHandoff,
  selectAuditor,
  selectImplementer,
  transition,
} from "../../scripts/harness/agent-router.mjs";

const config = JSON.parse(readFileSync(new URL("../../.github/agent-routing.json", import.meta.url), "utf8"));
const NOW = Date.parse("2026-12-12T12:00:00Z");
const NOW_ISO = new Date(NOW).toISOString();
const env = {}; // 従量課金の鍵なし

const known = (remaining) => ({ status: "known", remaining, resetsAt: "2026-12-12T15:00:00.000Z", notes: [] });
const unknown = { status: "unknown", remaining: null, resetsAt: null, notes: ["残量の情報なし"] };
const ctx = (assessments) => ({ assessments, config, env, now: NOW_ISO });
const started = (assessments) => transition(newState({ task: "t", branch: "claude/x", now: NOW_ISO }), { type: "start" }, ctx(assessments));

describe("実装担当の選定", () => {
  it("Claude の残量が十分なら Claude", () => {
    const r = selectImplementer({ assessments: { claude: known(0.8), codex: known(0.9), gemini: known(0.9) }, config, env });
    expect(r.agent).toBe("claude");
  });

  it("しきい値ちょうど（30%）は選ぶ・未満は選ばない", () => {
    expect(selectImplementer({ assessments: { claude: known(0.3), codex: known(0.9) }, config, env }).agent).toBe("claude");
    expect(selectImplementer({ assessments: { claude: known(0.29), codex: known(0.9) }, config, env }).agent).toBe("codex");
  });

  it("Claude が 30% 未満なら Codex", () => {
    const r = selectImplementer({ assessments: { claude: known(0.18), codex: known(0.6), gemini: known(0.9) }, config, env });
    expect(r.agent).toBe("codex");
    expect(r.reason).toContain("claude: 残り 18%");
  });

  it("Claude と Codex が 30% 未満なら Gemini", () => {
    const r = selectImplementer({ assessments: { claude: known(0.1), codex: known(0.2), gemini: known(0.5) }, config, env });
    expect(r.agent).toBe("gemini");
  });

  it("全 AI が不足なら新規実装を待機し、最も早いリセット時刻を返す", () => {
    const r = selectImplementer({
      assessments: { claude: known(0.1), codex: { ...known(0.2), resetsAt: "2026-12-12T13:00:00.000Z" }, gemini: known(0.05) },
      config,
      env,
    });
    expect(r).toMatchObject({ agent: null, status: "waiting", retryAfter: "2026-12-12T13:00:00.000Z" });
  });

  it("残量取得に失敗した候補は推測せず、取得できた候補を優先する", () => {
    const r = selectImplementer({ assessments: { claude: unknown, codex: unknown, gemini: known(0.4) }, config, env });
    expect(r.agent).toBe("gemini");
  });

  it("全候補が不明なら実装を始めない（既定 allowUnknown=false）", () => {
    const r = selectImplementer({ assessments: { claude: unknown, codex: unknown, gemini: unknown }, config, env });
    expect(r.status).toBe("waiting");
  });

  it("しきい値は設定で変えられる", () => {
    const c = { ...config, implementer: { ...config.implementer, minRemaining: 0.5 } };
    expect(selectImplementer({ assessments: { claude: known(0.4), codex: known(0.6) }, config: c, env }).agent).toBe("codex");
  });

  it("従量課金の鍵が設定された候補は選ばない（値は読まない）", () => {
    expect(billingBlockers(config.agents.claude, { ANTHROPIC_API_KEY: "x" })).toEqual(["ANTHROPIC_API_KEY"]);
    const r = selectImplementer({ assessments: { claude: known(0.9), codex: known(0.9) }, config, env: { ANTHROPIC_API_KEY: "x" } });
    expect(r.agent).toBe("codex");
    expect(r.reason).not.toContain("x）");
  });
});

describe("監査担当の選定", () => {
  const all = { claude: known(0.5), codex: known(0.5), gemini: known(0.5) };
  it.each([
    ["claude", "codex"],
    ["codex", "gemini"],
    ["gemini", "codex"],
  ])("%s の実装は %s が監査", (impl, auditor) => {
    expect(selectAuditor({ implementers: [impl], assessments: all, config, env }).agent).toBe(auditor);
  });

  it.each([
    ["claude", "gemini"],
    ["gemini", "claude"],
  ])("$0 の実装で第 1 候補が 10% 未満なら予備の $1", (impl, backup) => {
    const first = config.auditor.chains[impl][0];
    const r = selectAuditor({ implementers: [impl], assessments: { ...all, [first]: known(0.09) }, config, env });
    expect(r.agent).toBe(backup);
  });

  it("Codex の実装は Antigravity だけが監査し、不足なら Claude に回さず監査待ち（D-039）", () => {
    const r = selectAuditor({ implementers: ["codex"], assessments: { ...all, gemini: known(0.05) }, config, env });
    expect(r).toMatchObject({ agent: null, status: "waiting" });
  });

  it("codex/ ブランチでは Audit Gate が信頼する Antigravity 以外を監査に選ばない（D-039）", () => {
    // Gemini が最初の実装担当でも、codex/ ブランチなら Codex・Claude は監査しない
    const r = selectAuditor({ implementers: ["gemini"], assessments: all, config, env, branch: "codex/issue-1" });
    expect(r).toMatchObject({ agent: null, status: "waiting" });
    const c = selectAuditor({ implementers: ["codex"], assessments: all, config, env, branch: "codex/issue-1" });
    expect(c).toMatchObject({ agent: "gemini", gateTrusted: true });
  });

  it("Audit Gate が信頼しない監査担当を選んだときは、所有者の確認が要ると示す", () => {
    const r = selectAuditor({ implementers: ["codex"], assessments: all, config, env, branch: "claude/issue-1" });
    expect(r).toMatchObject({ agent: "gemini", gateTrusted: false });
    expect(r.reason).toContain("audit:human-override");
    expect(selectAuditor({ implementers: ["claude"], assessments: all, config, env, branch: "claude/issue-1" }).gateTrusted).toBe(true);
  });

  it("監査の最低残量は 10%（実装の 30% より低い）", () => {
    expect(selectAuditor({ implementers: ["claude"], assessments: { ...all, codex: known(0.1) }, config, env }).agent).toBe("codex");
  });

  it("自己監査の禁止: 実装に関わった AI は全員除外する", () => {
    const r = selectAuditor({ implementers: ["claude", "codex"], assessments: all, config, env });
    expect(r.agent).toBe("gemini");
    for (const impl of ["claude", "codex", "gemini"]) {
      expect(selectAuditor({ implementers: [impl], assessments: all, config, env }).agent).not.toBe(impl);
    }
  });

  it("監査担当の不在: 候補がいなければ監査待ち", () => {
    const r = selectAuditor({ implementers: ["claude"], assessments: { claude: known(1), codex: known(0.05), gemini: known(0.01) }, config, env });
    expect(r).toMatchObject({ agent: null, status: "waiting" });
    expect(selectAuditor({ implementers: ["claude", "codex", "gemini"], assessments: all, config, env }).status).toBe("waiting");
  });

  it("監査は 1 回につき 1 つの AI だけを選ぶ", () => {
    const r = selectAuditor({ implementers: ["claude"], assessments: all, config, env });
    expect(typeof r.agent).toBe("string");
  });
});

describe("状態遷移（引き継ぎ・監査・自動修正）", () => {
  const all = { claude: known(0.8), codex: known(0.8), gemini: known(0.8) };

  it("実装途中での利用制限: 次の担当へ引き継ぐ（上限に達した担当は除く）", () => {
    const { state } = started(all);
    expect(state.implementer).toBe("claude");
    // 残量の情報が古く Claude がまだ多く見えていても、上限に達した担当には戻さない
    const r = transition(state, { type: "impl-limit" }, ctx(all));
    expect(r.state).toMatchObject({ status: "implementing", implementer: "codex", implementers: ["claude", "codex"] });
    expect(r.action.reason).toContain("claude が利用上限");
    // 実装に関わった Claude・Codex は監査しない
    const a = transition(r.state, { type: "impl-done" }, ctx(all));
    expect(a.state.auditor).toBe("gemini");
  });

  it("実装担当の交代の上限を超えたら所有者に報告", () => {
    let { state } = started(all);
    for (let i = 0; i < config.limits.maxImplementerHandoffs; i++) state = transition(state, { type: "impl-limit" }, ctx(all)).state;
    const r = transition(state, { type: "impl-limit" }, ctx(all));
    expect(r.state.status).toBe("needs-human");
    expect(r.action.type).toBe("report-human");
  });

  it("引き継ぎ先がいなければ待機し、retry で再選定する", () => {
    const low = { claude: known(0.8), codex: known(0.1), gemini: known(0.1) };
    const { state } = started(low);
    const w = transition(state, { type: "impl-limit" }, ctx(low));
    expect(w.state.status).toBe("implementer-waiting");
    const r = transition(w.state, { type: "retry" }, ctx({ ...low, codex: known(0.9) }));
    expect(r.state).toMatchObject({ status: "implementing", implementer: "codex" });
  });

  it("上限に達した担当は、上限より後に取得した残量で回復を確かめるまで選び直さない", () => {
    const low = { claude: known(0.8), codex: known(0.1), gemini: known(0.1) };
    const { state } = started(low);
    const w = transition(state, { type: "impl-limit" }, ctx(low)).state;
    expect(transition(w, { type: "retry" }, ctx(low)).state.status).toBe("implementer-waiting");
    const fresh = { ...low, claude: { ...known(0.9), observedAt: "2026-12-12T13:00:00.000Z" } };
    expect(transition(w, { type: "retry" }, ctx(fresh)).state.implementer).toBe("claude");
  });

  it("上限の後に取得に失敗した・古い・リセット済みの情報（unknown）では解除しない", () => {
    const low = { claude: known(0.8), codex: known(0.1), gemini: known(0.1) };
    const w = transition(started(low).state, { type: "impl-limit" }, ctx(low)).state;
    const later = "2026-12-12T13:00:00.000Z";
    const failed = { ...unknown, observedAt: later, notes: ["取得失敗: 時間切れ"] };
    // allowUnknown=true の監査でも同じ。unknown の Claude は除外されたまま
    expect(transition(w, { type: "retry" }, ctx({ ...low, claude: failed })).state.status).toBe("implementer-waiting");
    const cfgUnknown = { ...config, implementer: { ...config.implementer, allowUnknown: true } };
    const r = transition(w, { type: "retry" }, { ...ctx({ ...low, claude: failed }), config: cfgUnknown });
    expect(r.state.status).toBe("implementer-waiting");
    expect(r.action.agent).toBeNull();
  });

  it("最初の実装担当とブランチの接頭辞が合わなければ止める（Audit Gate の信頼境界）", () => {
    const low = { claude: known(0.2), codex: known(0.8), gemini: known(0.8) };
    expect(() => transition(newState({ task: "t", branch: "claude/x", now: NOW_ISO }), { type: "start" }, ctx(low))).toThrow(/codex\//);
    const ok = transition(newState({ task: "t", branch: "codex/x", now: NOW_ISO }), { type: "start" }, ctx(low));
    expect(ok.state.implementer).toBe("codex");
    expect(branchMatches("gemini", "antigravity/x", config)).toBe(true);
    // 途中の引き継ぎは既存のブランチのまま（止めない）
    const h = transition(started({ ...low, claude: known(0.8) }).state, { type: "impl-limit" }, ctx(low));
    expect(h.state.implementer).toBe("codex");
  });

  it("監査途中での利用制限: 予備の監査担当へ引き継ぎ、尽きたら監査待ち", () => {
    let { state } = started(all);
    state = transition(state, { type: "impl-done" }, ctx(all)).state;
    expect(state.auditor).toBe("codex");
    const h = transition(state, { type: "audit-limit" }, ctx(all));
    expect(h.state).toMatchObject({ status: "auditing", auditor: "gemini" });
    const w = transition(h.state, { type: "audit-limit" }, ctx(all));
    expect(w.state.status).toBe("audit-waiting");
    expect(w.state.auditor).toBeNull();
  });

  it("重大な指摘は実装担当へ戻し、修正後に再監査する", () => {
    let { state } = started(all);
    state = transition(state, { type: "impl-done" }, ctx(all)).state;
    const f = transition(state, { type: "audit-result", critical: 0, high: 1 }, ctx(all));
    expect(f.state).toMatchObject({ status: "fixing", implementer: "claude", fixRounds: 1 });
    const a = transition(f.state, { type: "fix-done" }, ctx(all));
    expect(a.state).toMatchObject({ status: "auditing", auditor: "codex" });
    const ok = transition(a.state, { type: "audit-result", critical: 0, high: 0, medium: 0 }, ctx(all));
    expect(ok.state.status).toBe("ready-for-human");
  });

  it("修正担当の残量が足りなければ別の実装担当（今回の監査担当は除く）", () => {
    let { state } = started(all);
    state = transition(state, { type: "impl-done" }, ctx(all)).state; // 監査は codex
    const f = transition(state, { type: "audit-result", high: 2 }, ctx({ ...all, claude: known(0.1) }));
    expect(f.state.implementer).toBe("gemini");
    expect(transition(f.state, { type: "fix-done" }, ctx(all)).state.auditor).toBe("codex");
  });

  it("自動修正の上限到達（2 回）で所有者に報告する", () => {
    let { state } = started(all);
    state = transition(state, { type: "impl-done" }, ctx(all)).state;
    for (let i = 0; i < 2; i++) {
      state = transition(state, { type: "audit-result", critical: 1 }, ctx(all)).state;
      state = transition(state, { type: "fix-done" }, ctx(all)).state;
    }
    expect(state.fixRounds).toBe(2);
    const r = transition(state, { type: "audit-result", critical: 1 }, ctx(all));
    expect(r.state.status).toBe("needs-human");
    expect(r.action.type).toBe("report-human");
  });

  it("Medium だけなら自動修正せず、所有者の判断に回す", () => {
    let { state } = started(all);
    state = transition(state, { type: "impl-done" }, ctx(all)).state;
    const r = transition(state, { type: "audit-result", medium: 2 }, ctx(all));
    expect(r.state.status).toBe("ready-for-human");
    expect(r.action.reason).toContain("Medium");
  });

  it("同時起動: 同じタスクの二重の start と、状態に合わないイベントを拒否する", () => {
    const { state } = started(all);
    expect(() => transition(state, { type: "start" }, ctx(all))).toThrow(/二重起動/);
    expect(() => transition(state, { type: "audit-result" }, ctx(all))).toThrow();
  });
});

describe("同時編集・二重起動の防止", () => {
  it("ほかの PR と同じファイルを変更していれば検出する", () => {
    const prs = [
      { number: 1, branch: "codex/a", files: ["src/a.ts", "README.md"] },
      { number: 2, branch: "claude/me", files: ["src/a.ts"] },
    ];
    expect(findOverlaps(["src/a.ts", "src/b.ts"], prs, "claude/me")).toEqual([{ number: 1, branch: "codex/a", files: ["src/a.ts"] }]);
  });

  it("実行ロック: 2 つ目は取得できず、解放後・期限切れ後は取得できる", () => {
    const p = join(mkdtempSync(join(tmpdir(), "router-")), "lock");
    expect(acquireLock(p, { now: NOW }).ok).toBe(true);
    expect(acquireLock(p, { now: NOW + 60_000 }).ok).toBe(false);
    expect(acquireLock(p, { now: NOW + 31 * 60_000, ttlMinutes: 30 }).ok).toBe(true);
    releaseLock(p);
    expect(existsSync(p)).toBe(false);
    expect(acquireLock(p, { now: NOW }).ok).toBe(true);
  });
});

describe("引き継ぎファイル", () => {
  it("必要最小限の項目だけを書き、状態を復元できる（60 行以内）", () => {
    const { state } = started({ claude: known(0.8) });
    const text = renderHandoff(state, {
      done: "API を追加",
      remaining: "画面",
      tests: "npm run verify 成功",
      next: "mobile/src/x.tsx を作る",
      files: Array.from({ length: 40 }, (_, i) => `f${i}.ts`),
      config,
      now: NOW_ISO,
    });
    for (const s of ["目的", "完了した作業", "未完了の作業", "変更ファイル（40 件）", "テスト結果", "次にやること", "ほか 10 件"]) expect(text).toContain(s);
    expect(text.split("\n").length).toBeLessThanOrEqual(60);
    expect(parseHandoffState(text)).toMatchObject({ branch: "claude/x", implementer: "claude", status: "implementing" });
  });

  it("テスト結果の長いログは切り詰める", () => {
    const { state } = started({ claude: known(0.8) });
    const text = renderHandoff(state, { tests: "x".repeat(5000), files: [], config, now: NOW_ISO });
    expect(text.length).toBeLessThan(3000);
  });
});

describe("残量の取得と評価（模擬データ）", () => {
  it("Claude のセッションの残量イベント: 最も少ない枠を使う", () => {
    const ev = {
      created_at: "2026-12-12T11:50:00Z",
      rate_limit_event: {
        internal_anthropic_catchall: {
          rate_limit_info: {
            unifiedWindows: {
              five_hour: { resetsAt: 1797104400, utilization: 0.38 },
              seven_day: { resetsAt: 1797314400, utilization: 0.82 },
            },
          },
        },
      },
    };
    const picked = latestClaudeRateLimitEvent({ ccr: { data: [{ created_at: "2026-12-12T11:00:00Z", rate_limit_event: {} }, ev] } });
    const a = assessSnapshot(fromClaudeRateLimitEvent(picked), { now: NOW });
    expect(a.status).toBe("known");
    expect(a.remaining).toBeCloseTo(0.18);
    expect(a.window).toBe("seven_day");
  });

  it("Claude のステータスライン: 別モデル専用の枠は対象外、欠けた枠は使わない", () => {
    const snap = fromClaudeStatusline(
      { rate_limits: { five_hour: { used_percentage: 20, resets_at: 4102444800 }, seven_day_sonnet: { used_percentage: 99, resets_at: 4102444800 } } },
      NOW_ISO,
    );
    const a = assessSnapshot(snap, { now: NOW, model: "opus" });
    expect(a.remaining).toBeCloseTo(0.8);
    expect(a.notes.join()).toContain("別のモデル");
  });

  it("古い情報・リセット時刻を過ぎた情報・取得失敗は不明", () => {
    const old = { agent: "codex", observedAt: "2026-12-12T09:00:00Z", windows: [{ window: "short", remaining: 0.9, resetsAt: null }] };
    expect(assessSnapshot(old, { now: NOW, maxAgeMinutes: 60 }).status).toBe("unknown");
    const reset = { agent: "codex", observedAt: NOW_ISO, windows: [{ window: "short", remaining: 0.01, resetsAt: "2026-12-12T11:00:00Z" }] };
    expect(assessSnapshot(reset, { now: NOW }).status).toBe("unknown");
    expect(assessSnapshot({ agent: "gemini", observedAt: NOW_ISO, windows: [], error: "取得失敗" }, { now: NOW }).status).toBe("unknown");
    expect(assessSnapshot(null, { now: NOW }).status).toBe("unknown");
  });

  it("Codex App Server の rateLimits（短期枠・週間枠）", () => {
    const snap = fromCodexRateLimits({ rateLimits: { primary: { usedPercent: 10, resetsAt: 4102444800 }, secondary: { usedPercent: 75 } } }, NOW_ISO);
    expect(assessSnapshot(snap, { now: NOW }).remaining).toBeCloseTo(0.25);
  });

  it("模擬 Codex App Server と JSONL でやり取りできる・失敗や無応答は不明（null）", async () => {
    const fake = fileURLToPath(new URL("./fixtures/fake-codex-app-server.mjs", import.meta.url));
    const ok = await fetchCodexAppServer({ command: process.execPath, args: [fake, "ok"], timeoutMs: 5000 });
    expect(ok.windows.map((w) => w.window)).toEqual(["short-300m", "weekly-10080m"]);
    expect(ok.windows[1].remaining).toBeCloseTo(0.36);
    expect(await fetchCodexAppServer({ command: process.execPath, args: [fake, "error"], timeoutMs: 5000 })).toBeNull();
    expect(await fetchCodexAppServer({ command: process.execPath, args: [fake, "silent"], timeoutMs: 300 })).toBeNull();
    expect(await fetchCodexAppServer({ command: "/nonexistent/codex", timeoutMs: 1000 })).toBeNull();
  });

  it("Antigravity CLI の usage: 対象モデル群の行だけを読み、意味が決まらない行は使わない", () => {
    const text = [
      "Model group        Limit     Left    Resets",
      "Gemini 3 Pro       5h        42%     2026-12-12T15:00Z",
      "Gemini 3 Pro       weekly    12/50   2026-12-15T00:00Z",
      "Claude/GPT         5h        90%     2026-12-12T15:00Z",
      "Gemini Flash       used 10% left 90%",
    ].join("\n");
    const snap = parseAgyUsage(text, { observedAt: NOW_ISO });
    expect(snap.windows).toHaveLength(2);
    const a = assessSnapshot(snap, { now: NOW });
    expect(a.remaining).toBeCloseTo(0.24);
    expect(parseAgyUsage("Not signed in", { observedAt: NOW_ISO }).windows).toEqual([]);
  });

  it("null・空文字・真偽値の欠損値を残り 100% と読まない", () => {
    expect(fromClaudeStatusline({ rate_limits: { five_hour: { used_percentage: null } } }, NOW_ISO).windows).toEqual([]);
    expect(fromClaudeStatusline({ rate_limits: { five_hour: { used_percentage: "" } } }, NOW_ISO).windows).toEqual([]);
    expect(fromCodexRateLimits({ rateLimits: { primary: { usedPercent: null }, secondary: { usedPercent: true } } }, NOW_ISO).windows).toEqual([]);
    const ev = { created_at: NOW_ISO, rate_limit_info: { unifiedWindows: { five_hour: { utilization: null } } } };
    expect(fromClaudeRateLimitEvent(ev).windows).toEqual([]);
    const a = assessSnapshot({ agent: "x", source: "t", observedAt: NOW_ISO, windows: [{ window: "w", remaining: null }] }, { now: NOW });
    expect(a.status).toBe("unknown");
  });

  it("Antigravity CLI の usage: 使用数・日付を残りと読み違えない", () => {
    const used = parseAgyUsage("Gemini 3 Pro  weekly  45/50 used", { observedAt: NOW_ISO });
    expect(used.windows[0].remaining).toBeCloseTo(0.1);
    expect(parseAgyUsage("Gemini 3 Pro  left  resets 2026/12/15", { observedAt: NOW_ISO }).windows).toEqual([]);
    expect(parseAgyUsage("Gemini 3 Pro  left  60/50", { observedAt: NOW_ISO }).windows).toEqual([]);
    // 見出しが「Used」の表は使用率として読む。見出しも行も意味がなければ使わない
    const t = parseAgyUsage(["Model  Used  Resets", "Gemini 3 Pro  80%  2026-12-12T15:00Z"].join("\n"), { observedAt: NOW_ISO });
    expect(t.windows[0].remaining).toBeCloseTo(0.2);
    expect(parseAgyUsage(["Model  Quota", "Gemini 3 Pro  80%"].join("\n"), { observedAt: NOW_ISO }).windows).toEqual([]);
  });

  it("利用上限の文言を検出する（設定の正規表現）", () => {
    expect(isLimitMessage("You've reached your usage limit. Try again later.", config)).toBe(true);
    expect(isLimitMessage("Didn't find any major issues", config)).toBe(false);
  });
});

describe("CLI（作業ツリーの外の一時ディレクトリで実行）", () => {
  it("start → event の流れで引き継ぎファイルを書き、二重起動を拒否する", async () => {
    const { execFileSync } = await import("node:child_process");
    const dir = mkdtempSync(join(tmpdir(), "router-cli-"));
    const script = fileURLToPath(new URL("../../scripts/harness/agent-router.mjs", import.meta.url));
    const cfgPath = fileURLToPath(new URL("../../.github/agent-routing.json", import.meta.url));
    const run = (...a) => execFileSync(process.execPath, [script, ...a, "--config", cfgPath], { cwd: dir, encoding: "utf8", env: { PATH: process.env.PATH } });
    const snap = (agent, remaining) =>
      JSON.stringify({ agent, source: "test", observedAt: new Date().toISOString(), windows: [{ window: "w", remaining, resetsAt: null }] });
    mkdirSync(join(dir, ".agent-router/quota"), { recursive: true });
    writeFileSync(join(dir, ".agent-router/quota/claude.json"), snap("claude", 0.2));
    writeFileSync(join(dir, ".agent-router/quota/codex.json"), snap("codex", 0.7));
    // Codex が選ばれるのに claude/ ブランチを指定したら止め、状態を残さない
    expect(() => run("start", "--task", "テスト", "--branch", "claude/t", "--base", "HEAD")).toThrow();
    expect(existsSync(join(dir, ".agent-router/tasks/claude--t.json"))).toBe(false);
    // --slug なら選ばれた担当の接頭辞でブランチ名を作る
    const out = JSON.parse(run("start", "--task", "テスト", "--slug", "t", "--base", "HEAD"));
    expect(out.action).toMatchObject({ type: "launch-implementer", agent: "codex" });
    expect(out.launch.prompt).toContain("リポジトリ全体は読まない");
    const handoff = readFileSync(join(dir, "docs/state/handoff/codex--t.md"), "utf8");
    expect(handoff).toContain("状態: 実装中");
    expect(() => run("start", "--task", "テスト", "--branch", "codex/t")).toThrow();
    const done = JSON.parse(run("event", "impl-done", "--branch", "codex/t", "--tests", "verify 成功"));
    // Codex が実装したため監査は Antigravity（Gemini）だけ。残量不明でも監査は設定により候補になる
    expect(done.action).toMatchObject({ type: "launch-auditor", agent: "gemini", gateTrusted: true });
    expect(done.launch.prompt).toContain("コードを変更・commit・push しません");
  });
});
