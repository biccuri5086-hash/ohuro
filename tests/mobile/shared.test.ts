import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compareFeatures, judgeTowel } from "../../mobile/src/shared/photo-check";

// アプリの土台（Issue #135）の検査。
// - Web と共有する計算が、アプリ側からコピーなしで読めること
// - アプリの設定に、秘密情報や Web 向けの設定が入っていないこと

describe("Web と共有する写真チェックの計算", () => {
  it("同じ特徴は「ほぼ同じ写真」と判定される", () => {
    const f = { hash: Array(64).fill(0), histogram: [0.5, 0.5] };
    expect(compareFeatures(f, f).verdict).toBe("nearly-same");
  });

  it("タオルの判定は【仮】のしきい値で動く（入浴の証明ではない）", () => {
    expect(judgeTowel([{ categoryName: "bath towel", score: 0.9 }]).verdict).toBe("towel");
    expect(judgeTowel([{ categoryName: "bucket", score: 0.9 }]).verdict).toBe("not-sure");
  });
});

describe("アプリの設定", () => {
  const app = JSON.parse(readFileSync(new URL("../../mobile/app.json", import.meta.url), "utf8"));
  const eas = readFileSync(new URL("../../mobile/eas.json", import.meta.url), "utf8");

  it("iPhone と Android の識別子が同じ仮の値になっている", () => {
    expect(app.expo.ios.bundleIdentifier).toBe(app.expo.android.package);
  });

  it("Web 向けの書き出しを設定していない（アプリのみ。LP は Next.js）", () => {
    expect(app.expo.web).toBeUndefined();
  });

  it("EAS の設定に鍵・証明書・パスワードを書いていない", () => {
    expect(eas).not.toMatch(/password|secret|token|\.p8|\.p12|keystore/i);
  });
});
