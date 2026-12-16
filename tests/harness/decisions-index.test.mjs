import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findEntry, formatIndex, parseDecisions, run, shortStatus } from "../../scripts/harness/decisions-index.mjs";

const sample = `# DECISIONS.md — 決定記録

## 記録の書式

\`\`\`markdown
## D-xxx: <タイトル>
\`\`\`

---

## D-001: 初期製品要件の登録
- 日付: 2026-11-17
- 状態: 承認
- 種別: 仕様変更（初版）
- 変更内容: 初版

## D-017: 広告テストの見直し
- 日付: 2026-12-03
- 状態: 置換（→ D-032）
- 種別: 費用

## D-044: 例外承認
- 日付: 2026-12-16
- 状態: 承認（所有者が決定。ラベルの付与は所有者が行う）。番号は D-044 とした
- 種別: 監査の例外承認（\`audit:human-override\`）
- 保留:
  - 後で確認する
`;

describe("decisions-index", () => {
  it("書式の例（コードブロック内の D-xxx）は決定として数えない", () => {
    expect(parseDecisions(sample).map((e) => e.id)).toEqual(["D-001", "D-017", "D-044"]);
  });

  it("番号・日付・状態・種別・題名を 1 行にする", () => {
    expect(formatIndex(parseDecisions(sample)).split("\n")[0]).toBe("D-001 | 2026-11-17 | 承認 | 仕様変更 | 初期製品要件の登録");
  });

  it("状態は短くし、置換は置換先を残す", () => {
    expect(shortStatus("置換（→ D-032）")).toBe("置換→D-032");
    expect(shortStatus("承認（所有者が決定。ラベルは所有者）。番号は D-044")).toBe("承認");
    expect(shortStatus("提案")).toBe("提案");
    expect(shortStatus("")).toBe("不明");
  });

  it("欄が欠けていても落ちない", () => {
    const [e] = parseDecisions("## D-999: 欄なし\n- 変更内容: だけ\n");
    expect(e).toMatchObject({ id: "D-999", date: "-", status: "不明", kind: "-" });
  });

  it("番号で 1 件だけ引ける（大文字小文字は問わない）。次の決定の本文は含まない", () => {
    const entries = parseDecisions(sample);
    const hit = findEntry(entries, "d-017");
    expect(hit?.text).toContain("置換（→ D-032）");
    expect(hit?.text).not.toContain("D-044");
    expect(findEntry(entries, "D-000")).toBeNull();
  });

  it("run: 引数なしは全件、--tail は新しい方から、番号は本文、未知の番号は終了コード 1", () => {
    expect(run([], sample).out.split("\n")).toHaveLength(3);
    expect(run(["--tail", "1"], sample).out).toMatch(/^D-044 /);
    expect(run(["D-001"], sample).out).toContain("- 変更内容: 初版");
    expect(run(["D-123"], sample).code).toBe(1);
    expect(run(["--tail", "x"], sample).code).toBe(2);
  });

  it("実際の DECISIONS.md: 見出しの数と索引の行数が一致し、1 行は 200 字以内", () => {
    const text = readFileSync("DECISIONS.md", "utf8");
    const headings = text.split("\n").filter((l) => /^## D-\d+(?:-\d+)?: /.test(l)).length;
    const index = formatIndex(parseDecisions(text));
    expect(index.split("\n")).toHaveLength(headings);
    for (const line of index.split("\n")) expect(line.length).toBeLessThanOrEqual(200);
    // 全文（約 4.4 万字）の 1 割以下で一覧できること。これを超えたら索引の意味が薄れる
    expect(index.length).toBeLessThan(text.length / 10);
  });
});
