import { describe, expect, it } from "vitest";
import {
  checkFormat,
  checkForbidden,
  checkHandoffChanges,
  handoffFileName,
  MAX_LINES,
  parseNameStatus,
} from "../../scripts/harness/handoff-check.mjs";

// 検出対象の文字列はリポジトリに残さないよう、実行時に組み立てる
const j = (...parts) => parts.join("");

const valid = [
  "# 引き継ぎ: claude/issue-1-x",
  "- Issue: #1 / PR: #2",
  "- 更新: 2026-12-11 / 担当: Claude Code",
  "- 状態: 実装中",
  "## 今わかっていること（事実）",
  "- a",
  "## 次にやること",
  "1. b",
  "## 待っていること",
  "- なし",
  "## 未解決・推測",
  "- なし",
  "## 参照する決定",
  "- D-029",
].join("\n");

describe("handoff-check: 書式（Issue #122）", () => {
  it("正しい書式は通す", () => {
    expect(checkFormat(valid, "f.md")).toEqual([]);
  });
  it(`${MAX_LINES} 行を超えると検出する`, () => {
    const long = `${valid}\n${"- x\n".repeat(MAX_LINES)}`;
    expect(checkFormat(long, "f.md").join()).toContain("上限");
  });
  it("見出しが欠けると検出する", () => {
    expect(checkFormat(valid.replace("## 待っていること\n", ""), "f.md").join()).toContain("待っていること");
  });
  it("1 行目の形式が違うと検出する", () => {
    expect(checkFormat(valid.replace("# 引き継ぎ:", "# メモ:"), "f.md").join()).toContain("1 行目");
  });
  it("決められていない状態を検出する", () => {
    expect(checkFormat(valid.replace("実装中", "完了"), "f.md").join()).toContain("状態は");
  });
  it("状態の行がないと検出する", () => {
    expect(checkFormat(valid.replace("- 状態: 実装中\n", ""), "f.md").join()).toContain("状態: ");
  });
});

describe("handoff-check: 禁止情報（Issue #122）", () => {
  it("メールアドレスを検出する", () => {
    expect(checkForbidden(j("- 連絡先 ", "someone", "@", "example", ".com"), "f.md").join()).toContain("メールアドレス");
  });
  it("認証情報付きの接続文字列を検出する", () => {
    expect(checkForbidden(j("postgres", "://user:", "pw", "@host:5432/db"), "f.md").join()).toContain("接続文字列");
  });
  it("ユーザー名が空の認証情報付きの接続文字列も検出する（Codex 指摘）", () => {
    expect(checkForbidden(j("redis", "://:", "sample-pw", "@localhost:6379/0"), "f.md").join()).toContain("接続文字列");
  });
  it("認証情報のない URL は検出しない", () => {
    expect(checkForbidden("- https://example.com:8080/path と postgres://host/db", "f.md")).toEqual([]);
  });
  it("鍵の形式を検出する（secret-scan の規則）", () => {
    expect(checkForbidden(j("ghp_", "a".repeat(36)), "f.md").join()).toContain("github-token");
  });
  it("secret-scan の除外マーカーは引き継ぎファイルでは効かない", () => {
    expect(checkForbidden(j("ghp_", "a".repeat(36), " ", "secret-scan", ":allow"), "f.md")).not.toEqual([]);
  });
  it("@codex や Issue 番号・決定番号は検出しない", () => {
    expect(checkForbidden("- PR に @codex review を依頼済み（#120、D-029）\n- https://github.com/o/r/pull/1", "f.md")).toEqual([]);
  });
  it("検出結果に値そのものを含めない", () => {
    const value = j("ghp_", "b".repeat(36));
    expect(checkForbidden(value, "f.md").join()).not.toContain(value);
  });
});

describe("handoff-check: 競合対策（Issue #122）", () => {
  const branch = "claude/issue-1-x";
  const own = handoffFileName(branch);
  it("ブランチ名からファイル名を作る", () => {
    expect(own).toBe("claude--issue-1-x.md");
  });
  it("自分のファイルの追加・変更・削除は通す", () => {
    for (const status of ["A", "M", "D"]) {
      expect(checkHandoffChanges([{ status, path: `docs/state/handoff/${own}` }], branch)).toEqual([]);
    }
  });
  it("ほかのブランチのファイルの変更を検出する", () => {
    const errs = checkHandoffChanges([{ status: "M", path: "docs/state/handoff/claude--issue-2-y.md" }], branch);
    expect(errs.join()).toContain("ほかのブランチ");
  });
  it("自分のファイルの保管（日付つき）は通す", () => {
    expect(checkHandoffChanges([{ status: "A", path: `docs/state/handoff/archive/2026-12-11--${own}` }], branch)).toEqual([]);
  });
  it("ほかのブランチのファイルの保管を検出する", () => {
    const errs = checkHandoffChanges([{ status: "A", path: "docs/state/handoff/archive/2026-12-11--claude--issue-2-y.md" }], branch);
    expect(errs.join()).toContain("自分のブランチ");
  });
  it("保管済みファイルの変更・削除を検出する", () => {
    for (const status of ["M", "D"]) {
      const errs = checkHandoffChanges([{ status, path: `docs/state/handoff/archive/2026-12-01--${own}` }], branch);
      expect(errs.join()).toContain("変更・削除できません");
    }
  });
  it("名前の変更は削除と追加として扱う（-z の NUL 区切り）", () => {
    const changes = parseNameStatus(`R100\0docs/state/handoff/${own}\0docs/state/handoff/archive/2026-12-11--${own}\0`);
    expect(changes).toEqual([
      { status: "D", path: `docs/state/handoff/${own}` },
      { status: "A", path: `docs/state/handoff/archive/2026-12-11--${own}` },
    ]);
    expect(checkHandoffChanges(changes, branch)).toEqual([]);
  });
  it("日本語を含むパスも分解でき、ほかのブランチの保管として検出する（Codex 指摘: 引用符付きの出力ですり抜けない）", () => {
    const path = "docs/state/handoff/archive/2026-12-11--claude--issue-2-お風呂.md";
    const changes = parseNameStatus(`A\0${path}\0M\0docs/state/handoff/README.md\0`);
    expect(changes).toEqual([
      { status: "A", path },
      { status: "M", path: "docs/state/handoff/README.md" },
    ]);
    expect(checkHandoffChanges(changes, branch).join()).toContain("自分のブランチ");
  });
  it("複製は追加として扱う", () => {
    expect(parseNameStatus("C090\0a.md\0docs/state/handoff/x.md\0")).toEqual([{ status: "A", path: "docs/state/handoff/x.md" }]);
  });
  it("ブランチ名が分からなくても、保管済みファイルの変更・削除を検出する（Codex 指摘）", () => {
    for (const status of ["M", "D"]) {
      const errs = checkHandoffChanges([{ status, path: `docs/state/handoff/archive/2026-12-01--${own}` }], "");
      expect(errs.join()).toContain("変更・削除できません");
    }
  });
  it("ブランチ名が分からないとき、作業中のファイルの変更と保管の追加は省略せず違反にする（Codex 指摘）", () => {
    for (const path of [`docs/state/handoff/${own}`, `docs/state/handoff/archive/2026-12-11--${own}`]) {
      expect(checkHandoffChanges([{ status: "A", path }], "").join()).toContain("ブランチ名が分からない");
    }
  });
  it("README の変更は対象外", () => {
    expect(checkHandoffChanges([{ status: "M", path: "docs/state/handoff/README.md" }], branch)).toEqual([]);
  });
});
