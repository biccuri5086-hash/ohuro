import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkHandoffChanges, checkHandoffTree, HANDOFF_DIR } from "../../scripts/harness/handoff-check.mjs";
import { GH_TIMEOUT_MS, runHook } from "../../scripts/harness/session-brief.mjs";

const branch = "codex/issue-125-session-hooks";
const name = "codex--issue-125-session-hooks.md";
const sha = "a".repeat(40);
const handoff = [
  `# 引き継ぎ: ${branch}`, "- Issue: #125 / PR: 未作成", "- 更新: 2026-12-19", "- 状態: 実装中",
  "## 今わかっていること（事実）", "- #123 マージ済み", "## 次にやること", "- フックを検証する",
  "## 待っていること", "- 相談役の判断", "## 未解決・推測", "- なし", "## 参照する決定", "- D-123-1",
].join("\n");

describe("セッション引き継ぎフック（#125）", () => {
  let root, dir, runGit, runGh;
  let currentBranch, currentHead, ahead;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "ohuro-session-"));
    dir = join(root, HANDOFF_DIR);
    mkdirSync(join(dir, "archive"), { recursive: true });
    writeFileSync(join(dir, name), handoff);
    writeFileSync(join(root, "docs", "state", "DECISIONS_INDEX.md"), "# 索引\n## 採用しない判断（却下・置換）\n| D-001 | 例 |\n");
    currentBranch = branch;
    currentHead = sha;
    ahead = "1";
    runGit = vi.fn((args) => {
      if (args[0] === "rev-parse") return args.includes("--abbrev-ref") ? currentBranch : currentHead;
      if (args[0] === "rev-list") return ahead;
      if (args[0] === "status") return " M private-file\0?? .env\0";
      if (args[0] === "diff") return " 1 file changed, 2 insertions(+), 1 deletion(-)\n";
      throw Error("unexpected git command");
    });
    runGh = vi.fn(() => [{ number: 190, isDraft: true, mergeStateStatus: "BLOCKED", title: "非表示の題名" }]);
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const execute = (event, fields = {}) => runHook({ session_id: "session-1", hook_event_name: event, ...fields }, { root, runGit, runGh });

  it("開始時は枝・PR・採用しない判断・次の作業・待ちを40行以内で出す", () => {
    const long = handoff.replace("- フックを検証する", Array.from({ length: 20 }, (_, i) => `- フックを検証する ${i}`).join("\n"));
    writeFileSync(join(dir, name), long);
    const result = execute("SessionStart");
    expect(result).toContain(branch);
    expect(result).toContain("PR #190: Draft / BLOCKED");
    expect(result).toContain("DECISIONS_INDEX.md（1件）");
    expect(result).toContain("フックを検証する");
    expect(result).toContain("相談役の判断");
    expect(result).not.toContain("非表示の題名");
    expect(result.split("\n").length).toBeLessThanOrEqual(40);
    expect(runGh).toHaveBeenCalledWith(["pr", "list", "--repo", "biccuri5086-hash/ohuro", "--head", branch, "--state", "open", "--limit", "10", "--json", "number,isDraft,mergeStateStatus"], root, GH_TIMEOUT_MS);
    expect(GH_TIMEOUT_MS).toBe(10_000);
  });

  it("API 取得失敗と秘密を含む handoff・入力は生の値を出さず、通常の作業を継続する", () => {
    const value = ["ghp_", "a".repeat(36)].join("");
    const raw = ["name", "@", "example", ".com"].join("");
    runGh.mockImplementation(() => { throw Error(value); });
    const fallback = execute("SessionStart", { transcript_path: raw, last_assistant_message: value });
    expect(fallback).toContain("GitHub 取得失敗");
    expect(fallback).toContain("相談役の判断");
    expect(fallback).not.toContain(value);
    expect(fallback).not.toContain(raw);
    writeFileSync(join(dir, name), `${handoff}\n- ${value}`);
    const filtered = execute("SessionStart");
    expect(filtered).not.toContain(value);
    expect(filtered).not.toContain("相談役の判断");
  });

  it("手動・自動の圧縮前には機械メモだけ作り、パス・入力本文・差分本文を出さない", () => {
    const path = join(dir, name.replace(/\.md$/, ".auto.md"));
    for (const trigger of ["manual", "auto"]) {
      expect(execute("PreCompact", { trigger, custom_instructions: "非公開メッセージ" })).toContain("保存しました");
      const output = readFileSync(path, "utf8");
      expect(output).toContain("変更件数: 2");
      expect(output).toContain("1 / 2 / 1");
      expect(output).not.toContain("private-file");
      expect(output).not.toContain(".env");
      expect(output).not.toContain("非公開メッセージ");
      expect(readFileSync(join(dir, name), "utf8")).toBe(handoff);
    }
    expect(runGh).not.toHaveBeenCalled();
    expect(checkHandoffChanges([{ status: "A", path: `${HANDOFF_DIR}/${name.replace(/\.md$/, ".auto.md")}` }], branch)).toHaveLength(1);
  });

  it("Stop の未更新注意はセッションと枝につき1回。stop_hook_active は再通知しない", () => {
    execute("SessionStart");
    // main より先行していても、開始後のコミットがなければ注意を出さない。
    expect(execute("Stop")).toBe("");
    currentHead = "b".repeat(40);
    expect(execute("Stop", { stop_hook_active: true })).toBe("");
    const warning = JSON.parse(execute("Stop", { stop_hook_active: false }));
    expect(warning.decision).toBe("block");
    expect(warning.reason).toContain("引き継ぎ");
    expect(execute("Stop")).toBe("");
    execute("SessionStart", { source: "compact" });
    expect(execute("Stop")).toBe("");
  });

  it("ローカル専用の自動生成物はツリー検査対象外だが、PR への追加は拒否する", () => {
    const autoName = name.replace(/\.md$/, ".auto.md");
    const sample = ["sample", "@", "example", ".com"].join("");
    writeFileSync(join(dir, autoName), sample);
    expect(checkHandoffTree(dir)).toEqual([]);
    for (const status of ["A", "M"]) {
      expect(checkHandoffChanges([{ status, path: `${HANDOFF_DIR}/${autoName}` }], branch)).toHaveLength(1);
    }
  });

  it("有効な handoff の更新・archive への移動、コミットなし、main、別セッションを区別する", () => {
    execute("SessionStart");
    writeFileSync(join(dir, name), handoff.replace("フックを検証する", "次回は CI 確認"));
    currentHead = "b".repeat(40);
    expect(execute("Stop")).toBe("");
    execute("SessionStart", { session_id: "session-2" });
    renameSync(join(dir, name), join(dir, "archive", `2026-12-19--${name}`));
    expect(execute("Stop", { session_id: "session-2" })).toBe("");
    execute("SessionStart", { session_id: "session-3" });
    ahead = "0";
    expect(execute("Stop", { session_id: "session-3" })).toBe("");
    currentBranch = "main";
    execute("SessionStart", { session_id: "session-4" });
    expect(execute("Stop", { session_id: "session-4" })).toBe("");
  });

  it("不正な枝名・他の枝の機械メモは出力先や内容を上書きしない", () => {
    currentBranch = "../outside";
    expect(execute("PreCompact")).toContain("取得できません");
    expect(existsSync(join(root, "outside.auto.md"))).toBe(false);
    currentBranch = branch;
    const path = join(dir, name.replace(/\.md$/, ".auto.md"));
    writeFileSync(path, "# 自動引き継ぎ: other\n");
    expect(execute("PreCompact")).toContain("保存できません");
    expect(readFileSync(path, "utf8")).toBe("# 自動引き継ぎ: other\n");
  });

  it("既存の Bash ガードと deny/ask を保ち、登録は3種のコマンド型フックだけを追加する", () => {
    const settings = JSON.parse(readFileSync(".claude/settings.json", "utf8"));
    expect(settings.permissions.allow).toBeUndefined();
    expect(settings.permissions.deny).toContain("Read(./.env)");
    expect(settings.permissions.deny).toContain("mcp__github__merge_pull_request");
    expect(settings.permissions.ask).toContain("mcp__github__actions_run_trigger");
    expect(settings.hooks.PreToolUse).toEqual([{ matcher: "Bash", hooks: [{ type: "command", command: 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/guard-bash.mjs"', timeout: 10 }] }]);
    for (const event of ["SessionStart", "PreCompact", "Stop"]) {
      expect(settings.hooks[event][0].hooks[0]).toMatchObject({ type: "command", command: 'node "$CLAUDE_PROJECT_DIR/scripts/harness/session-brief.mjs"' });
      expect(settings.hooks[event][0].hooks[0].permissionDecision).toBeUndefined();
    }
    expect(readFileSync(".gitignore", "utf8")).toContain("/docs/state/handoff/*.auto.md");
    expect(readFileSync(".gitignore", "utf8")).toContain("/.session-handoff/");
  });
});
