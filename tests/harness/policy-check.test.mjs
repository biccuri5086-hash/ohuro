import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  changedDecisionIds,
  checkDecisionEntries,
  checkDeletedFiles,
  checkPackageJson,
  checkSource,
  isMobileFile,
} from "../../scripts/harness/policy-check.mjs";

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
    expect(checkSource(`${dot("skip")}("x", () => {}); // policy:allow-skip D-7-1`, "tests/a.test.ts")).toEqual([]);
    expect(checkSource(`${dot("skip")}("x", () => {}); // policy:allow-skip D-123-0`, "tests/a.test.ts")).toHaveLength(1);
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
  describe("アプリ（mobile/。D-037・Issue #139）", () => {
    it("mobile/ のファイルを判定する", () => {
      expect(isMobileFile("mobile/App.tsx")).toBe(true);
      expect(isMobileFile("mobile/src/shared/photo-check.ts")).toBe(true);
      expect(isMobileFile("src/lib/photo-check/compare.ts")).toBe(false);
      expect(isMobileFile("tests/mobile/shared.test.ts")).toBe(false);
    });
    it("外部AI API の参照を検出する", () => {
      expect(checkSource(`fetch("https://${aiHost}/v1/responses")`, "mobile/src/photo.ts").join()).toContain("外部AI API");
    });
    it('"use client" がなくてもクライアントとして扱う（ガチャ・コインの抽選）', () => {
      const src = "export function draw(){ return Math.random(); }";
      expect(checkSource(src, "mobile/src/gacha/draw.ts").join()).toContain("クライアント");
      expect(checkSource(src, "mobile/src/ui/sparkle.ts")).toEqual([]);
    });
    it("service_role の参照と EXPO_PUBLIC_ での公開を検出する", () => {
      expect(checkSource("const k = process.env.SUPABASE_SERVICE_ROLE_KEY;", "mobile/src/a.ts")).toHaveLength(1);
      expect(checkSource("process.env.EXPO_PUBLIC_SUPABASE_SERVICE_ROLE_KEY", "mobile/src/a.ts").join()).toContain(
        "EXPO_PUBLIC_",
      );
    });
    it("アプリから src/server の読み込みを検出する", () => {
      expect(checkSource('import { draw } from "../../../src/server/gacha";', "mobile/src/a.ts")).toHaveLength(1);
      expect(checkSource('const s = require("../../src/server/coins");', "mobile/src/a.ts")).toHaveLength(1);
      expect(checkSource('import "../../src/server/coins";', "mobile/src/a.ts")).toHaveLength(1);
      expect(checkSource('const m = await import("../../src/server/coins");', "mobile/src/a.ts")).toHaveLength(1);
      expect(checkSource('export { judgeTowel } from "../../../src/lib/photo-check/config";', "mobile/src/a.ts")).toEqual(
        [],
      );
    });
    it("Storage 利用を検出する", () => {
      expect(checkSource('supabase.storage.from("photos")', "mobile/src/a.ts")).toHaveLength(1);
    });
    it("mobile/package.json の 3D ライブラリを、ファイル名つきで検出する", () => {
      expect(checkPackageJson({ dependencies: { "expo-three": "1" } }, "mobile/package.json").join()).toContain(
        "mobile/package.json",
      );
      expect(checkPackageJson({ dependencies: { "react-native-filament": "1" } }, "mobile/package.json")).toHaveLength(1);
      expect(checkPackageJson({ dependencies: { expo: "58" } }, "mobile/package.json")).toEqual([]);
    });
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

  it("ID を渡すと、その記録だけを検査する（過去の記録は書き換えない）", () => {
    const text = [entry("D-001", "承認", "相談役が記録"), entry("D-106", "承認", "なし")].join("\n");
    const errors = checkDecisionEntries(text, new Set(["D-106"]));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("D-106");
    expect(checkDecisionEntries(text, new Set())).toEqual([]);
    expect(checkDecisionEntries(text, new Set(["D-001"]))[0]).toContain("D-001");
  });

  describe("変更された記録の見つけ方（記録ごとに中身を比べる。Codex 指摘 PR #74）", () => {
    const base = [entry("D-001", "承認", "相談役が記録"), entry("D-107", "承認", url)].join("\n");

    it("変更がなければ空。新しい記録は変更として扱う", () => {
      expect([...changedDecisionIds(base, base)]).toEqual([]);
      expect([...changedDecisionIds(base, `${base}\n${entry("D-108", "提案", "未承認")}`)]).toEqual(["D-108"]);
      expect([...changedDecisionIds("", base)]).toEqual(["D-001", "D-107"]);
    });

    it("証跡の行を消すと、その記録の変更として検査する（1 件目）", () => {
      const after = base.replace(`- 承認の証跡: ${url}\n`, "");
      const ids = changedDecisionIds(base, after);
      expect([...ids]).toEqual(["D-107"]);
      expect(checkDecisionEntries(after, ids)[0]).toContain("D-107");
    });

    it("証跡の行を空行に置き換えても、その記録の変更として検査する（3 件目）", () => {
      const after = base.replace(`- 承認の証跡: ${url}`, "");
      expect(after).not.toBe(base);
      const ids = changedDecisionIds(base, after);
      expect([...ids]).toEqual(["D-107"]);
      expect(checkDecisionEntries(after, ids)[0]).toContain("D-107");
    });

    it("空行・区切り線・行末の空白だけの変更は、記録の変更とみなさない（2 件目）", () => {
      expect([...changedDecisionIds(base, base.replace("\n\n## D-107", "\n## D-107"))]).toEqual([]);
      expect([...changedDecisionIds(base, base.replace("\n## D-107", "\n---\n\n## D-107"))]).toEqual([]);
      expect([...changedDecisionIds(base, base.replace("- 変更内容: 例", "- 変更内容: 例   "))]).toEqual([]);
    });

    it("中身の変更は、行の並びがずれていても正しい記録に結びつける", () => {
      const after = `${entry("D-000", "提案", "未承認")}\n${base.replace("相談役が記録", "書き換え")}`;
      expect([...changedDecisionIds(base, after)].sort()).toEqual(["D-000", "D-001"]);
    });
  });
});
