import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  changedDecisionIds,
  checkDecisionEntries,
  checkDecisions,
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

describe("1 件 1 ファイルの決定の記録（docs/decisions/。Issue #390）", () => {
  const record = (id, state = "提案", evidence = "未承認") =>
    [`## ${id}: 例`, "- 日付: 2026-12-31", `- 状態: ${state}`, `- 承認の証跡: ${evidence}`, "- 変更内容: 例", ""].join("\n");
  const url = "https://github.com/o/r/issues/1#issuecomment-1";
  const legacy = record("D-001", "承認", "相談役が記録") + record("D-5-1");
  let root;

  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], {
      cwd: root,
      encoding: "utf8",
    });
  const write = (name, text) => writeFileSync(join(root, name), text);
  const add = (name, text) => write(`docs/decisions/${name}`, text);
  /** base を main にした検査。checkDecisions は作業ツリーの git を使うため、一時リポジトリへ移って実行する */
  const check = () => {
    const cwd = process.cwd();
    process.chdir(root);
    try {
      return checkDecisions({ base: "main" });
    } finally {
      process.chdir(cwd);
    }
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "decisions-"));
    mkdirSync(join(root, "docs/decisions"), { recursive: true });
    git("init", "-q", "-b", "main");
    write("DECISIONS.md", legacy);
    add("README.md", "# 書き方\n## D-xxx: <タイトル>\n");
    add("D-6-1.md", record("D-6-1", "承認", url));
    git("add", "-A");
    git("commit", "-q", "-m", "base");
    git("checkout", "-q", "-b", "work");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("「提案」と、URL のある「承認」の新しい記録は通す", () => {
    add("D-7-1.md", record("D-7-1"));
    add("D-7-2.md", record("D-7-2", "承認", url));
    expect(check()).toEqual([]);
  });

  it("URL のない「承認」は、追加でも分岐点からの書き換えでも検出する", () => {
    add("D-7-1.md", record("D-7-1", "承認"));
    add("D-6-1.md", record("D-6-1", "承認", "未承認"));
    git("add", "-A");
    git("commit", "-q", "-m", "head");
    const errors = check();
    expect(errors).toHaveLength(2);
    expect(errors.join()).toContain("D-7-1:");
    expect(errors.join()).toContain("D-6-1:");
  });

  it("DECISIONS.md の記録は、残したままの書き写しも、移すことも検出する", () => {
    add("D-5-1.md", record("D-5-1", "承認", url));
    expect(check().join()).toContain("重複");
    write("DECISIONS.md", record("D-001", "承認", "相談役が記録"));
    expect(check()).toEqual([expect.stringContaining("移さず")]);
  });

  it("ファイル名と見出しの番号の不一致、1 ファイルに複数の記録を検出する", () => {
    add("D-7-1.md", record("D-7-2"));
    expect(check().join()).toContain("ファイル名と同じ番号");
    add("D-7-1.md", record("D-7-1") + record("D-7-3"));
    expect(check().join()).toContain("1 つだけ");
    add("D-7-1.md", `- 状態: 承認\n${record("D-7-1")}`);
    expect(check().join()).toContain("最初の行");
  });

  it("別のファイル同士の同じ番号は置けない（ファイル名の違いで逃げられない）", () => {
    add("D-7-1.md", record("D-7-1"));
    add("D-7-1-copy.md", record("D-7-1", "承認"));
    expect(check().join()).toContain("D-<Issue番号>-<連番>.md");
  });

  it("名前や種類の違うファイル、README.md に書いた記録を検出する", () => {
    add("D-7-1.MD", record("D-7-1", "承認"));
    mkdirSync(join(root, "docs/decisions/sub"));
    symlinkSync("../../DECISIONS.md", join(root, "docs/decisions/D-8-1.md"));
    add("README.md", record("D-9-1", "承認"));
    const errors = check().join("\n");
    for (const name of ["D-7-1.MD", "sub", "D-8-1.md", "README.md"]) expect(errors).toContain(`docs/decisions/${name}:`);
  });

  it("検査の外になる書き方の「状態」は認めない", () => {
    for (const line of ["- 状態：承認", "- 状態: **承認**", "* 状態: 承認", "- 状態: 提案\n  - 状態 : 承認"]) {
      add("D-7-1.md", record("D-7-1").replace("- 状態: 提案", line));
      expect(check().join(), line).toContain("状態");
    }
  });

  it("DECISIONS.md が無くても docs/decisions/ は検査する", () => {
    rmSync(join(root, "DECISIONS.md"));
    add("D-7-1.md", record("D-7-1", "承認"));
    expect(check().join()).toContain("D-7-1:");
  });
});
