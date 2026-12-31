import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BACKGROUNDS, CHARACTERS, LOGO, MOTIONS } from "../../scripts/sns/assets.mjs";
import { bgm } from "../../scripts/sns/bgm.mjs";
import { stageHtml, timeline } from "../../scripts/sns/stage.mjs";
import { xHtml } from "../../scripts/sns/x-cards.mjs";

const load = (f) => JSON.parse(readFileSync(new URL(`../../marketing/sns/${f}`, import.meta.url), "utf8"));
const ig = load("ideas-instagram.json");
const x = load("ideas-x.json");

// 表現のルール（marketing/sns/README.md「出してはいけないもの」）の一部。網羅的ではない
const BANNED = [
  [/効果|健康|医学|科学的|ストレス|うつ|ADHD|治る|治す/, "効果・医学的な示唆"],
  [/不潔|汚い|臭い/, "入らない人を責める表現"],
  [/必ず入れる|入れるようになる|習慣になる|習慣化でき/, "行動の変化の断定"],
  [/ランキング|満足度|口コミ|ダウンロード数|App Store|Google Play|配信中|リリース済み|今だけ|急いで/, "実績・公開済み・焦らせる表現"],
  [/[\w.+-]+@[\w-]+\.\w+|github\.com|biccuri/i, "連絡先・リポジトリ"],
];
const checkText = (p, texts) => {
  for (const [re, why] of BANNED) expect(texts.join("\n"), `${p.id}: ${why}`).not.toMatch(re);
};

describe("SNS のネタ帳", () => {
  it("番号が重ならない", () => {
    const ids = [...ig, ...x].map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it("素材のファイルがすべてある", () => {
    for (const { file } of [...Object.values(BACKGROUNDS), ...Object.values(CHARACTERS), { file: LOGO }]) expect(existsSync(file), file).toBe(true);
  });
  it.each(ig.map((p) => [p.id, p]))("%s: 場面・長さ・表現", (_, p) => {
    expect(["reel", "cards"]).toContain(p.format);
    expect(p.scenes.length).toBeGreaterThanOrEqual(4);
    expect(p.scenes.length).toBeLessThanOrEqual(5);
    for (const s of p.scenes) {
      expect(Object.keys(BACKGROUNDS)).toContain(s.bg);
      expect(Object.keys(CHARACTERS)).toContain(s.char);
      expect(MOTIONS).toContain(s.motion);
      expect(s.sec).toBeGreaterThanOrEqual(1.5);
      expect(s.text.split("\n").length).toBeLessThanOrEqual(2);
    }
    expect(timeline(p.scenes).total).toBeLessThanOrEqual(15);
    expect(p.hashtags.length).toBeLessThanOrEqual(5);
    checkText(p, [p.caption, p.alt, ...p.scenes.flatMap((s) => [s.text, s.say ?? ""])]);
    expect(stageHtml(p, p.format)).toContain("開発中のアプリ・コンセプトイメージ");
  });
  it.each(x.map((p) => [p.id, p]))("%s: 項目・長さ・表現・根拠", (_, p) => {
    expect(p.source, "実話の根拠").toBeTruthy();
    for (const k of p.template === "trouble" ? ["happened", "cause", "fix"] : ["note", "shotIdea"]) expect(p[k], k).toBeTruthy();
    expect([...p.text].length).toBeLessThanOrEqual(140);
    checkText(p, [p.text, p.headline, p.happened ?? "", p.cause ?? "", p.fix ?? "", p.note ?? ""]);
    expect(xHtml(p)).toContain("<h1");
  });
  it("一覧にない背景・テンプレートはエラーにする", () => {
    const s = { bg: "none", char: "yuno", motion: "hop", sec: 2, text: "a" };
    expect(() => stageHtml({ id: "t", scenes: [s] }, "reel")).toThrow("背景");
    expect(() => xHtml({ id: "t", template: "none" })).toThrow("テンプレート");
  });
  it("文章の中の記号は HTML として解釈しない", () => {
    expect(xHtml({ id: "t", template: "trouble", headline: "<b>", happened: "a", cause: "b", fix: "c" })).toContain("&lt;b&gt;");
  });
  it("BGM は指定した長さの、無音でない WAV になる", () => {
    const wav = bgm(2, 8000);
    expect(wav.length).toBeGreaterThanOrEqual(2 * 8000 * 4);
    expect(wav.subarray(44).some((b) => b !== 0)).toBe(true);
  });
});
