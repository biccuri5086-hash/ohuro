import { describe, expect, it } from "vitest";
import { checkDecisionIndex, nextDecisionId, renderDecisionIndex, splitDecisionEntries } from "../../scripts/harness/decision-index.mjs";
import { changedDecisionIds, checkDecisionEntries } from "../../scripts/harness/policy-check.mjs";

const entry = (id, title, state, extra = "", date = "2026-12-18") =>
  [`## ${id}: ${title}`, `- 日付: ${date}`, `- 状態: ${state}`, extra, ""].join("\n");

describe("決定索引（Issue #123）", () => {
  it("旧番号と Issue ごとの新番号を完全に識別する", () => {
    const source = [entry("D-123", "旧番号", "承認"), entry("D-123-1", "新番号", "提案"), entry("D-123-2", "同じ Issue", "却下")].join("\n");
    expect(splitDecisionEntries(source).map((record) => record.id)).toEqual(["D-123", "D-123-1", "D-123-2"]);
    expect(nextDecisionId(source, 123)).toBe("D-123-3");
    expect(nextDecisionId(source, 125)).toBe("D-125-1");
    expect(nextDecisionId(source, 1)).toBe("D-1-1");
    expect(() => nextDecisionId(source, "0")).toThrow();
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

  it("承認証跡の検査も連番を含む完全な ID を扱い、旧記録を再検査しない", () => {
    const before = entry("D-123", "旧判断", "承認");
    const after = before + entry("D-123-1", "新判断", "承認", "- 承認の証跡: 未承認");
    const changed = changedDecisionIds(before, after);
    expect([...changed]).toEqual(["D-123-1"]);
    expect(checkDecisionEntries(after, changed)).toEqual([expect.stringContaining("D-123-1:")]);
    expect(checkDecisionEntries(entry("D-7-1", "新判断", "承認"))).toHaveLength(1);
  });
});
