import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { compareFeatures } from "@/lib/photo-check/compare";
import { judgeTowel } from "@/lib/photo-check/config";

// アプリの土台（Issue #135）の検査。
// ルートの Vitest からは mobile/ の中の TypeScript を読み込まない
// （mobile/tsconfig.json は Expo の設定を引き継ぐため、mobile/ の依存がない CI では読み込めない）。
// 共有ができていることは、アプリの入口が src/lib を指していることと、アプリ側にコピーがないことで確かめる。
// アプリの書き出しに実際に入ることは `npm --prefix mobile run export:check` で確かめる。

const mobileDir = fileURLToPath(new URL("../../mobile/", import.meta.url));
const read = (rel: string) => readFileSync(join(mobileDir, rel), "utf8");

function listSources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name.startsWith(".")) return [];
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return listSources(p);
    return /\.(ts|tsx|js)$/.test(name) ? [p] : [];
  });
}

describe("Web と共有する写真チェックの計算", () => {
  it("アプリの入口は src/lib/photo-check を読み込む（コピーしない）", () => {
    const entry = read("src/shared/photo-check.ts");
    expect(entry).toContain('from "../../../src/lib/photo-check/compare"');
    expect(entry).toContain('from "../../../src/lib/photo-check/config"');
  });

  it("アプリ側に同じ計算の定義を持たない", () => {
    for (const file of listSources(mobileDir)) {
      const src = readFileSync(file, "utf8");
      expect(src, file).not.toMatch(/function\s+(differenceHash|colorHistogram|compareFeatures|judgeTowel)\b/);
    }
  });

  it("Metro が src/lib を読めるように設定している", () => {
    expect(read("metro.config.js")).toMatch(/watchFolders\s*=\s*\[path\.resolve\(__dirname,\s*"\.\.\/src\/lib"\)\]/);
  });

  it("共有する計算は Web と同じ結果を返す（【仮】のしきい値。入浴の証明ではない）", () => {
    const f = { hash: Array(64).fill(0), histogram: [0.5, 0.5] };
    expect(compareFeatures(f, f).verdict).toBe("nearly-same");
    expect(judgeTowel([{ categoryName: "bath towel", score: 0.9 }]).verdict).toBe("towel");
    expect(judgeTowel([{ categoryName: "bucket", score: 0.9 }]).verdict).toBe("not-sure");
  });
});

describe("アプリの設定", () => {
  const app = JSON.parse(read("app.json"));
  const eas = read("eas.json");

  it("iPhone と Android の識別子が同じ仮の値になっている", () => {
    expect(app.expo.ios.bundleIdentifier).toBe(app.expo.android.package);
  });

  it("Web 向けの書き出しを設定していない（アプリのみ。LP は Next.js）", () => {
    expect(app.expo.web).toBeUndefined();
  });

  it("開発用ビルド（developmentClient）を使うなら expo-dev-client を依存に入れている（Codex の指摘・PR #141）", () => {
    const pkg = JSON.parse(read("package.json"));
    const usesDevClient = Object.values(JSON.parse(eas).build ?? {}).some((p) => (p as { developmentClient?: boolean }).developmentClient);
    expect(usesDevClient).toBe(true);
    expect(pkg.dependencies["expo-dev-client"]).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("EAS の設定に鍵・証明書・パスワードを書いていない", () => {
    expect(eas).not.toMatch(/password|secret|token|\.p8|\.p12|keystore/i);
  });
});
