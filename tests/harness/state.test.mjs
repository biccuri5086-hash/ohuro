import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HANDOFF_DIR } from "../../scripts/harness/handoff-check.mjs";
import { readGitHub, readHandoffs, renderState } from "../../scripts/harness/state.mjs";

const name = "codex--issue-126-obsidian-copy.md";
const handoff = [
  "# 引き継ぎ: codex/issue-126-obsidian-copy",
  "- Issue: #126 / PR: 未作成",
  "- 更新: 2026-12-18",
  "- 状態: 実装中",
  "## 今わかっていること（事実）",
  "- #129 はマージ済み",
  "## 次にやること",
  "- 検証を実行",
  "## 待っていること",
  "- 所有者による確認",
  "## 未解決・推測",
  "- なし",
  "## 参照する決定",
  "- なし",
].join("\n");

describe("state: 所有者向けの現在地（Issue #126）", () => {
  let root;
  let dir;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "ohuro-state-"));
    dir = join(root, HANDOFF_DIR);
    mkdirSync(join(dir, "archive"), { recursive: true });
    writeFileSync(join(dir, name), handoff);
    writeFileSync(join(dir, "README.md"), "ひな形");
    writeFileSync(join(dir, "archive", "2026-12-11--old.md"), "保管したメモ");
    writeFileSync(join(dir, "codex--issue-126-obsidian-copy.auto.md"), "圧縮前の機械メモ");
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("リポジトリの有効な作業中 handoff と GitHub の状態を生成する", () => {
    const github = { issues: [{ number: 126, title: "現在地メモ" }], prs: [{ number: 176, title: "アート監査", isDraft: true, mergeStateStatus: "BLOCKED", statusCheckRollup: [{ context: "audit-gate / independent-audit", state: "PENDING" }] }] };
    const result = renderState(readHandoffs(root), github, new Date("2026-12-18T00:00:00Z"));
    expect(result).toContain("2026-12-18T00:00:00.000Z");
    expect(result).toContain("正本: リポジトリ");
    expect(result).toContain("- #126 現在地メモ");
    expect(result).toContain("#176 (Draft) / マージ状態: BLOCKED / 独立監査: 待ち アート監査");
    expect(result).toContain("検証を実行");
    expect(result).toContain("所有者による確認");
    expect(result).not.toContain("保管したメモ");
    expect(result).not.toContain("ひな形");
    expect(result).not.toContain("圧縮前の機械メモ");
  });

  it("GitHub は読み取り専用とし、片方の取得失敗でも残りと handoff を表示する", () => {
    const run = vi.fn().mockImplementationOnce(() => { throw new Error("raw-error"); }).mockReturnValueOnce([{ number: 126 }]);
    const result = renderState(readHandoffs(root), readGitHub(run));
    expect(run).toHaveBeenNthCalledWith(1, ["pr", "list", "--json", "number,title,isDraft,mergeStateStatus,statusCheckRollup"]);
    expect(run).toHaveBeenNthCalledWith(2, ["issue", "list", "--label", "status:approved", "--json", "number,title"]);
    expect(result).toContain("GitHub 取得失敗（未確認）");
    expect(result).toContain("#126");
    expect(result).toContain("検証を実行");
    expect(result).not.toContain("raw-error");
  });

  it("禁止情報の混入、書式不正の handoff を内容ごと除外する", () => {
    const mail = ["sample", "@", "example", ".com"].join("");
    writeFileSync(join(dir, name), `${handoff}\n- ${mail}`);
    writeFileSync(join(dir, "broken.md"), "書式不正の内容");
    const output = renderState(readHandoffs(root), { issues: [{ number: 126, title: mail }], prs: [] });
    expect(output).toContain("2 件は読取・書式・禁止情報検査で除外");
    expect(output).not.toContain(mail);
    expect(output).toContain("題名は非表示");
    expect(output).not.toContain("書式不正の内容");
  });

  it("生成結果の写しを作成できなくても、引き継ぎを同じ内容から再開できる", () => {
    const before = readdirSync(dir).sort();
    const github = { prs: [], issues: [] };
    const now = new Date("2026-12-18T00:00:00Z");
    const output = renderState(readHandoffs(root), github, now);
    // 存在しない宛先への書き出しで、外部コピーの更新失敗を模擬する。
    expect(() => writeFileSync(join(root, "unavailable", "00_現在地.md"), output)).toThrow();
    expect(readFileSync(join(dir, name), "utf8")).toBe(handoff);
    expect(readdirSync(dir).sort()).toEqual(before);
    expect(renderState(readHandoffs(root), github, now)).toBe(output);
  });
});
