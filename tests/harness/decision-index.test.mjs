import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkDecisionIndex, checkNewDecisionIds, nextDecisionId, readDecisionSource, renderDecisionIndex, splitDecisionEntries } from "../../scripts/harness/decision-index.mjs";
import { changedDecisionIds, checkDecisionEntries } from "../../scripts/harness/policy-check.mjs";

const entry = (id, title, state, extra = "", date = "2026-12-18") =>
  [`## ${id}: ${title}`, `- 日付: ${date}`, `- 状態: ${state}`, extra, ""].join("\n");

describe("決定索引（Issue #123）", () => {
  it("DECISIONS.md と docs/decisions/ の両方を読み、README.md は読まない（Issue #390）", () => {
    const root = mkdtempSync(join(tmpdir(), "decision-source-"));
    try {
      mkdirSync(join(root, "docs/decisions"), { recursive: true });
      writeFileSync(join(root, "DECISIONS.md"), entry("D-001", "旧判断", "承認"));
      writeFileSync(join(root, "docs/decisions/D-123-1.md"), entry("D-123-1", "新判断", "提案"));
      writeFileSync(join(root, "docs/decisions/README.md"), "## D-9-9: 例\n");
      const source = readDecisionSource(root);
      expect(splitDecisionEntries(source).map((record) => record.id)).toEqual(["D-001", "D-123-1"]);
      expect(nextDecisionId(source, 123)).toBe("D-123-2");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("旧番号と Issue ごとの新番号を完全に識別する", () => {
    const source = [entry("D-123", "旧番号", "承認"), entry("D-123-1", "新番号", "提案"), entry("D-123-2", "同じ Issue", "却下")].join("\n");
    expect(splitDecisionEntries(source).map((record) => record.id)).toEqual(["D-123", "D-123-1", "D-123-2"]);
    expect(nextDecisionId(source, 123)).toBe("D-123-3");
    expect(nextDecisionId(source, 125)).toBe("D-125-1");
    expect(nextDecisionId(source, 1)).toBe("D-1-1");
    expect(() => nextDecisionId(source, "0")).toThrow();
  });

  it("新規記録への旧形式番号の使用を拒否し、既存番号の更新は許容する", () => {
    const base = entry("D-051", "既存", "提案");
    const updated = entry("D-051", "既存", "承認");
    expect(checkNewDecisionIds(base, updated + entry("D-123-1", "新規", "提案"))).toEqual([]);
    expect(checkNewDecisionIds(base, updated + entry("D-052", "旧形式の追加", "提案"))).toEqual([
      expect.stringContaining("D-052:"),
    ]);
  });

  it("却下・置換を分け、部分変更と提案だけの置換は全体を無効にしない", () => {
    const source = [
      entry("D-001", "旧判断", "承認", "", "2026-12-01"),
      entry("D-002", "古い部分変更対象", "承認"),
      entry("D-003", "却下案", "却下"),
      entry("D-004", "明示的な置換済み", "置換（→ D-123-1）"),
      entry("D-005", "提案の対象", "承認"),
      entry("D-123-1", "新判断", "承認", "- 置換対象: D-001"),
      entry("D-123-2", "D-002 の一部変更", "決定"),
      entry("D-123-3", "未承認案", "提案", "- 置換対象: D-005"),
    ].join("\n");
    const [active, excluded] = renderDecisionIndex(source).split("## 採用しない判断");
    expect(active).toContain("| D-002 | 古い部分変更対象 | 2026-12-18 | 承認 | — | D-123-2 |");
    expect(active).toContain("| D-005 | 提案の対象");
    expect(active).not.toContain("| D-001 | 旧判断");
    expect(excluded).toContain("| D-001 | 旧判断 | 2026-12-01 | 承認 | D-123-1 | — |");
    expect(excluded).toContain("| D-003 | 却下案");
    expect(excluded).toContain("| D-004 | 明示的な置換済み | 2026-12-18 | 置換 | D-123-1 | — |");
  });

  it("生成結果は決定的で、古い索引・重複番号・不正な番号を検出する", () => {
    const source = entry("D-001", "旧判断", "承認");
    const index = renderDecisionIndex(source);
    expect(checkDecisionIndex(source, index)).toEqual([]);
    expect(checkDecisionIndex(source, index.replaceAll("\n", "\r\n"))).toEqual([]);
    expect(checkDecisionIndex(source + entry("D-7-1", "追加", "提案"), index)).toHaveLength(1);
    expect(() => renderDecisionIndex(source + source)).toThrow("重複");
    expect(() => renderDecisionIndex(entry("D-123-0", "不正", "提案"))).toThrow();
  });

  it("明示された置換先・一部変更先に存在しない番号、誤記、自己参照があれば失敗する", () => {
    const base = entry("D-001", "旧判断", "承認");
    for (const target of ["D-999", "D-O01", "D-001、D-O02", "D-123-1"]) {
      for (const field of ["置換対象", "一部変更対象"]) {
        const source = base + entry("D-123-1", "新判断", "承認", `- ${field}: ${target}`);
        expect(() => renderDecisionIndex(source)).toThrow(field);
        expect(checkDecisionIndex(source, "")).toHaveLength(1);
      }
    }
  });

  it("全体の直接置換、引用された部分変更、明示の一部変更を区別する", () => {
    const source = [
      entry("D-001", "全体変更対象", "承認"),
      entry("D-002", "部分変更対象", "承認"),
      entry("D-003", "明示的な部分変更対象", "承認"),
      entry("D-123-1", "新判断", "承認", "- 変更内容: D-001 を置き換える。\n- D-002 の「内容」を置き換える。\n- 一部変更対象: D-003"),
    ].join("\n");
    const [active, excluded] = renderDecisionIndex(source).split("## 採用しない判断");
    expect(excluded).toContain("| D-001 | 全体変更対象 | 2026-12-18 | 承認 | D-123-1 | — |");
    expect(active).toContain("| D-002 | 部分変更対象 | 2026-12-18 | 承認 | — | D-123-1 |");
    expect(active).toContain("| D-003 | 明示的な部分変更対象 | 2026-12-18 | 承認 | — | D-123-1 |");
  });

  it("承認証跡の検査も連番を含む完全な ID を扱い、旧記録を再検査しない", () => {
    const before = entry("D-123", "旧判断", "承認");
    const after = before + entry("D-123-1", "新判断", "承認", "- 承認の証跡: 未承認");
    const changed = changedDecisionIds(before, after);
    expect([...changed]).toEqual(["D-123-1"]);
    expect(checkDecisionEntries(after, changed)).toEqual([expect.stringContaining("D-123-1:")]);
    expect(checkDecisionEntries(entry("D-7-1", "新判断", "承認"))).toHaveLength(1);
  });
});
