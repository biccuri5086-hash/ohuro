import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  classifyCandidate,
  fromClaudeRateLimitEvent,
  fromCodexRateLimits,
  handoffAfterLimit,
  handoffText,
  readCodexSessionsDir,
  isCodexLimitMessage,
  selectAuditor,
  selectionRecord,
} from "../../scripts/harness/select-auditor.mjs";

const config = JSON.parse(readFileSync(".github/auditor-selection.json", "utf8"));
const NOW = Date.parse("2026-12-11T13:00:00Z");
const fresh = "2026-12-11T12:50:00Z";
const stale = "2026-12-11T10:00:00Z";
const w = (window, remaining, observedAt = fresh, source = "mock") => ({ window, remaining, observedAt, source });
const pick = (implementer, quota) => selectAuditor({ implementer, quota, config, now: NOW });

describe("設定（初期値）", () => {
  it("閾値は 20%（仮）、候補順は所有者の指定どおり", () => {
    expect(config.lowRemainingThreshold).toBe(0.2);
    expect(config.candidates).toEqual({
      claude: ["codex", "gemini"],
      codex: ["claude", "gemini"],
      gemini: ["codex", "claude"],
    });
  });
});

describe("selectAuditor（模擬データ）", () => {
  it("通常時: 第一候補の枠がすべて 20% より多ければ第一候補", () => {
    const d = pick("claude", { codex: [w("short", 0.7), w("weekly", 0.5)], gemini: [w("daily", 0.9)] });
    expect(d.auditor).toBe("codex");
    expect(d.reason).toContain("short 残り 70%");
  });
  it("残量低下時: 第一候補のどれかの枠が 20% 以下なら第二候補", () => {
    const d = pick("claude", { codex: [w("short", 0.6), w("weekly", 0.2)], gemini: [w("daily", 0.5)] });
    expect(d.auditor).toBe("gemini");
    expect(d.reason).toContain("見送り: codex");
  });
  it("残量不明時: 新しい残量を確認できた候補を、候補順より優先する", () => {
    const d = pick("codex", { claude: [], gemini: [w("daily", 0.8)] });
    expect(d.auditor).toBe("gemini");
  });
  it("古い情報は不明扱い", () => {
    const d = pick("codex", { claude: [w("five_hour", 0.9, stale)], gemini: [w("daily", 0.8)] });
    expect(d.auditor).toBe("gemini");
    expect(d.chain[0].status).toBe("unknown");
  });
  it("全員不明なら候補順で第一候補を選ぶ（理由に明記）", () => {
    const d = pick("gemini", {});
    expect(d.auditor).toBe("codex");
    expect(d.reason).toContain("残量不明");
  });
  it("確認できた候補がすべて低ければ監査待ち（有料 API に移らない）", () => {
    const d = pick("claude", { codex: [w("weekly", 0.1)], gemini: [w("daily", 0.05)] });
    expect(d.auditor).toBeNull();
    expect(d.status).toBe("waiting");
  });
  it("低い候補より不明の候補を選ぶ", () => {
    expect(pick("claude", { codex: [w("short", 0.1)] }).auditor).toBe("gemini");
  });
  it("実装担当は監査役にならない", () => {
    for (const impl of ["claude", "codex", "gemini"]) {
      expect(pick(impl, {}).chain.map((c) => c.name)).not.toContain(impl);
    }
  });
  it("コンテキストウィンドウの空きは利用残量として使わない", () => {
    const c = classifyCandidate([w("context_window", 0.9)], { threshold: 0.2, maxAgeMinutes: 60, now: NOW });
    expect(c.status).toBe("unknown");
    const d = pick("codex", { claude: [w("five_hour", 0.9, fresh, "context-window")], gemini: [] });
    expect(d.chain[0].status).toBe("unknown");
  });
  it("閾値は設定で変えられる", () => {
    const d = selectAuditor({ implementer: "claude", quota: { codex: [w("short", 0.3)] }, config: { ...config, lowRemainingThreshold: 0.4 }, now: NOW });
    expect(d.auditor).toBe("gemini");
  });
});

describe("利用上限時の引き継ぎ", () => {
  it("1 回だけ次の候補へ引き継ぐ", () => {
    const d = handoffAfterLimit({ implementer: "claude", quota: {}, config, tried: ["codex"], now: NOW });
    expect(d.auditor).toBe("gemini");
    expect(d.reason).toContain("利用上限");
  });
  it("2 回目は引き継がず監査待ち", () => {
    const d = handoffAfterLimit({ implementer: "codex", quota: {}, config, tried: ["claude", "gemini"], now: NOW });
    expect(d.status).toBe("waiting");
  });
  it("Codex の上限メッセージを判定する（文言は設定の正規表現）", () => {
    expect(isCodexLimitMessage("You've reached your usage limit.", config)).toBe(true);
    expect(isCodexLimitMessage("Didn't find any major issues.", config)).toBe(false);
  });
});

describe("残量の取得元", () => {
  it("Claude の rate_limit_event（実物と同じ構造）を残量に変換する", () => {
    const ev = {
      created_at: "2026-12-11T13:12:18Z",
      rate_limit_event: {
        internal_anthropic_catchall: {
          rate_limit_info: {
            unifiedWindows: {
              five_hour: { status: "allowed_warning", utilization: 0.95 },
              seven_day: { status: "allowed", utilization: 0.63 },
            },
          },
        },
      },
    };
    const ws = fromClaudeRateLimitEvent(ev);
    expect(ws.map((x) => [x.window, Number(x.remaining.toFixed(2))])).toEqual([["five_hour", 0.05], ["seven_day", 0.37]]);
    const d = selectAuditor({ implementer: "codex", quota: { claude: ws }, config, now: Date.parse("2026-12-11T13:15:00Z") });
    expect(d.auditor).toBe("gemini");
  });
  it("Codex の rate_limits（used_percent）を残量に変換する", () => {
    const ws = fromCodexRateLimits({ primary: { used_percent: 30 }, secondary: { used_percent: 85 } }, fresh);
    expect(ws.map((x) => [x.window, Number(x.remaining.toFixed(2))])).toEqual([["short", 0.7], ["weekly", 0.15]]);
  });
});

describe("記録", () => {
  it("監査役・選定理由・差分・結果欄と機械可読ブロックを含む", () => {
    const d = pick("claude", {});
    const r = selectionRecord({ implementer: "claude", decision: d, head: "abc1234", base: "origin/main", launch: "github-comment" });
    expect(r).toContain("監査役: codex");
    expect(r).toContain("origin/main...abc1234");
    expect(r).toContain("監査結果: 監査待ち");
    expect(r).toMatch(/<!-- ohuro-auditor-selection \{.*"auditor":"codex".*\} -->/);
    expect(r).not.toContain("@codex");
  });
});

describe("監査の指摘への対応（PR #132）", () => {
  it("Codex のセッション記録は、ファイルの更新日時ではなく残量イベントの日時で最新を選ぶ", () => {
    const dir = mkdtempSync(join(tmpdir(), "codex-sessions-"));
    const ev = (ts, used) => JSON.stringify({ timestamp: ts, payload: { rate_limits: { primary: { used_percent: used } } } });
    const older = join(dir, "a.jsonl");
    const newer = join(dir, "b.jsonl");
    writeFileSync(newer, ev("2026-12-11T12:59:00Z", 95) + "\n");
    writeFileSync(older, ev("2026-12-11T12:30:00Z", 10) + "\n");
    utimesSync(newer, new Date("2026-12-11T12:00:00Z"), new Date("2026-12-11T12:00:00Z"));
    const ws = readCodexSessionsDir(dir);
    expect(Number(ws[0].remaining.toFixed(2))).toBe(0.05);
    expect(pick("claude", { codex: ws }).auditor).toBe("gemini");
  });
  it("引き継ぎ文の比較元は --base の指定に従う（選定記録と一致）", () => {
    const t = handoffText({ expected: "x", branch: "b", base: "release", head: "abc1234", tests: "ok" });
    expect(t).toContain("git diff release...abc1234");
    const out = JSON.parse(
      execFileSync("node", ["scripts/harness/select-auditor.mjs", "--implementer", "claude", "--base", "release", "--head", "abc1234"], { encoding: "utf8" }),
    );
    expect(out.handoff).toContain("git diff release...abc1234");
  });
});
