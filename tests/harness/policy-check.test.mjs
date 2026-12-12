import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkDecisionEntries, checkDeletedFiles, checkPackageJson, checkSource, parseChangedLines } from "../../scripts/harness/policy-check.mjs";

const USE_CLIENT = '"use client";\n';
// 検出対象の書き方をそのまま書くとこのファイル自体が違反になるため、実行時に組み立てる
const dot = (name) => ["it", name].join(".");
const aiHost = ["api", "openai", "com"].join(".");

describe("policy-check", () => {
  it("外部AI API の参照を検出する", () => {
    expect(checkSource(`fetch("https://${aiHost}/v1/responses")`, "src/lib/photo.ts").join()).toContain("外部AI API");
  });
  it("service_role の公開を検出する", () => {
    expect(checkSource("process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY", "src/a.ts")).toHaveLength(1);
    expect(checkSource(`${USE_CLIENT}const k = process.env.SUPABASE_SERVICE_ROLE_KEY;`, "src/a.tsx")).toHaveLength(1);
  });
  it("クライアントでのガチャ抽選を検出する", () => {
    const src = `${USE_CLIENT}export function draw(){ return Math.random(); }`;
    expect(checkSource(src, "src/components/gacha/Draw.tsx").join()).toContain("クライアント");
    expect(checkSource(src, "src/components/ui/Sparkle.tsx")).toEqual([]);
  });
  it("サーバー専用モジュールに server-only を要求する", () => {
    expect(checkSource("export const x = 1;", "src/server/gacha.ts")).toHaveLength(1);
    expect(checkSource('import "server-only";\nexport const x = 1;', "src/server/gacha.ts")).toEqual([]);
  });
  it("クライアントから src/server の import を検出する", () => {
    expect(checkSource(`${USE_CLIENT}import { draw } from "@/server/gacha";`, "src/a.tsx")).toHaveLength(1);
  });
  it("Storage 利用を検出する", () => {
    expect(checkSource('supabase.storage.from("photos")', "src/a.ts")).toHaveLength(1);
  });
  it("テストの .only と承認なし skip を検出する", () => {
    expect(checkSource(`${dot("only")}("x", () => {});`, "tests/a.test.ts")).toHaveLength(1);
    expect(checkSource(`${dot("skip")}("x", () => {});`, "tests/a.test.ts")).toHaveLength(1);
    expect(checkSource(`${dot("skip")}("x", () => {}); // policy:allow-skip D-004`, "tests/a.test.ts")).toEqual([]);
  });
  it("testRulesOnly ではテスト規則のみ適用する", () => {
    const src = `"${aiHost}"\n${dot("only")}("x", () => {});`;
    expect(checkSource(src, "tests/harness/x.test.mjs", { testRulesOnly: true })).toHaveLength(1);
  });
  it("3D ライブラリの追加を禁止する", () => {
    expect(checkPackageJson({ dependencies: { three: "1" } })).toHaveLength(1);
    expect(checkPackageJson({ devDependencies: { "@react-three/fiber": "1" } })).toHaveLength(1);
    expect(checkPackageJson({ dependencies: { next: "16" } })).toEqual([]);
  });
  it("テスト削除は承認がなければ検出する", () => {
    const deleted = ["tests/harness/a.test.mjs", "src/lib/x.spec.ts", "docs/old.md"];
    expect(checkDeletedFiles(deleted, false)).toHaveLength(2);
    expect(checkDeletedFiles(deleted, true)).toEqual([]);
  });
});

describe("DECISIONS.md の承認の証跡（Issue #72）", () => {
  const entry = (id, state, evidence) => [`## ${id}: 例`, "- 日付: 2026-12-03", `- 状態: ${state}`, `- 承認の証跡: ${evidence}`, "- 変更内容: 例", ""].join("\n");
  const url = "https://github.com/biccuri5086-hash/ohuro/pull/70#issuecomment-7383343762";

  it("「承認」なのに GitHub のコメントの URL がなければ検出する", () => {
    const errors = checkDecisionEntries(entry("D-100", "承認", "セッション内の所有者の回答"));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("D-100");
  });

  it("「決定」も承認と同じに扱い、URL がなければ検出する", () => {
    expect(checkDecisionEntries(entry("D-101", "決定（所有者がセッション内で選択）", "Issue #38"))).toHaveLength(1);
  });

  it("承認コメント・レビューコメントの URL があれば通す", () => {
    expect(checkDecisionEntries(entry("D-102", "承認", `所有者の承認コメント ${url}`))).toEqual([]);
    const review = "https://github.com/o/r/pull/1#discussion_r4787105455";
    expect(checkDecisionEntries(entry("D-103", "承認", review))).toEqual([]);
  });

  it("PR や Issue そのものの URL だけでは承認の証跡にならない", () => {
    expect(checkDecisionEntries(entry("D-104", "承認", "https://github.com/o/r/pull/70"))).toHaveLength(1);
  });

  it("「提案」は URL がなくても通す", () => {
    expect(checkDecisionEntries(entry("D-105", "提案（承認コメント待ち）", "未承認"))).toEqual([]);
  });

  it("変更された行を含む記録だけを検査する（過去の記録は書き換えない）", () => {
    const text = [entry("D-001", "承認", "人間が記録"), entry("D-106", "承認", "なし")].join("\n");
    const second = text.split("\n").findIndex((l) => l.startsWith("## D-106")) + 1;
    const errors = checkDecisionEntries(text, new Set([second + 2]));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("D-106");
    // 変更のない記録（D-001）は検査しない。変更すれば検査する
    expect(checkDecisionEntries(text, new Set()).length).toBe(0);
    expect(checkDecisionEntries(text, new Set([2]))[0]).toContain("D-001");
    // 前の記録の末尾の空行が変更に含まれても、前の記録は検査しない
    const blank = second - 1;
    expect(text.split("\n")[blank - 1]).toBe("");
    expect(checkDecisionEntries(text, new Set([blank]))).toEqual([]);
  });

  it("証跡の行を消すだけの変更（削除だけのハンク）も、その記録の変更として検査する（Codex 指摘 PR #74）", () => {
    const dir = mkdtempSync(join(tmpdir(), "policy-decisions-"));
    try {
      const git = (...args) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf8" });
      git("init", "-q");
      const before = [entry("D-001", "承認", "人間が記録"), entry("D-107", "承認", url)].join("\n");
      writeFileSync(join(dir, "DECISIONS.md"), before);
      git("add", ".");
      git("commit", "-q", "-m", "base");
      const after = before.replace(`- 承認の証跡: ${url}\n`, "");
      writeFileSync(join(dir, "DECISIONS.md"), after);
      const diff = git("diff", "--unified=0", "--", "DECISIONS.md");
      expect(diff).toMatch(/\+\d+,0 @@/);
      const errors = checkDecisionEntries(after, parseChangedLines(diff));
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain("D-107");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("削除だけのハンクは、削除した位置の前後の行を変更行として扱う", () => {
    expect([...parseChangedLines("@@ -3 +2,0 @@\n")]).toEqual([2, 3]);
    expect([...parseChangedLines("@@ -1 +0,0 @@\n")]).toEqual([1]);
    expect([...parseChangedLines("@@ -5,0 +6,2 @@\n")]).toEqual([6, 7]);
  });

  it("空行・区切り線だけを消すハンクは、前後の記録を検査対象にしない（Codex 指摘 PR #74 の 2 件目）", () => {
    expect([...parseChangedLines("@@ -36 +35,0 @@\n-\n")]).toEqual([]);
    expect([...parseChangedLines("@@ -36,2 +35,0 @@\n-   \n----\n")]).toEqual([]);
    expect([...parseChangedLines("@@ -36 +35,0 @@\n----\n")]).toEqual([]);
    // 中身のある行を一緒に消したら、これまでどおり前後の行を変更行として扱う
    expect([...parseChangedLines("@@ -36,2 +35,0 @@\n-\n-- 承認の証跡: x\n")]).toEqual([35, 36]);
    // 続くハンクの中身は、前のハンクの判定に混ざらない
    expect([...parseChangedLines("@@ -3 +2,0 @@\n-\n@@ -9 +8,0 @@\n-本文\n")]).toEqual([8, 9]);
  });

  it("過去の記録の間の空行を消すだけの PR は、その記録を検査しない（実際の git diff で再現）", () => {
    const dir = mkdtempSync(join(tmpdir(), "policy-decisions-"));
    try {
      const git = (...args) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf8" });
      git("init", "-q");
      const before = [entry("D-001", "承認", "人間が記録"), entry("D-002", "承認", "人間が記録")].join("\n");
      writeFileSync(join(dir, "DECISIONS.md"), before);
      git("add", ".");
      git("commit", "-q", "-m", "base");
      const after = before.replace("\n\n## D-002", "\n## D-002");
      expect(after).not.toBe(before);
      writeFileSync(join(dir, "DECISIONS.md"), after);
      const diff = git("diff", "--unified=0", "--", "DECISIONS.md");
      expect(diff).toMatch(/\+\d+,0 @@/);
      expect(checkDecisionEntries(after, parseChangedLines(diff))).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
