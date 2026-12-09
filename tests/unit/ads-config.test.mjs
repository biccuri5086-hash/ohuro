import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ADS, AUDIO, FORMATS, landingUrl, LP_URL, VIDEO, VOICE } from "../../scripts/ads/ads.config.mjs";
import { VOICE_DIR, VOICE_MANIFEST, voiceFile } from "../../scripts/ads/voice-files.mjs";

// 声で読ませる文（narration）も表現ルールの対象にする（Issue #91）
const textOf = (ad) =>
  [ad.headline, ad.primaryText, ad.cta, ...ad.scenes.flatMap((s) => [...s.lines, s.sub ?? "", s.narration ?? ""])].join("\n");

// 広告表現のルール（docs/legal/GATE0_LEGAL_CHECKLIST.md 4〜5章）を機械的に確認する。網羅的ではない
const BANNED = [
  [/あなたは|あなたも|君は/, "受け手の属性・状態を決めつける表現"],
  [/効果|治る|治す|改善され|健康|医学|科学的|ストレス|うつ|ADHD/, "効果・医学的な示唆"],
  [/No\.?\s?1|ナンバーワン|ランキング|満足度|口コミ|レビュー|万人|ダウンロード数/, "存在しない実績・評価"],
  [/今すぐダウンロード|App Store|Google Play|配信中|リリース済み/, "ストア公開済みに見せる表現"],
  [/必ず|絶対|確実/, "断定・誇張"],
  // 未検証の行動変容を断定する言い方（Codex 指摘 PR #18）。「変えたい」「変えることを目指す」のような目標表現は可
  [/(?:変える|変わる|変えます|変わります|なくなる|なくせる|解消)(?:[。、！!）)]|$)/m, "行動変容・効果の断定"],
];

describe("広告素材の定義（G0-7）", () => {
  it("A/B の2本で、識別子が UTM の規則に沿い重複しない", () => {
    expect(ADS.map((a) => a.id)).toEqual(["ad_a_v1", "ad_b_v1"]);
    for (const ad of ADS) {
      expect(ad.utm.utm_content).toBe(ad.id);
      for (const v of Object.values(ad.utm)) expect(v).toMatch(/^[A-Za-z0-9_.-]{1,100}$/);
    }
  });
  it("遷移先は本番の LP（ohuro-quest.com）で、広告ごとに utm_content が違う（Issue #47）", () => {
    expect(LP_URL).toBe("https://ohuro-quest.com/");
    const urls = ADS.map((a) => new URL(landingUrl(a)));
    for (const [i, u] of urls.entries()) {
      expect(u.origin).toBe("https://ohuro-quest.com");
      expect(u.pathname).toBe("/");
      expect(u.searchParams.get("utm_source")).toBe("instagram");
      expect(u.searchParams.get("utm_medium")).toBe("paid_social");
      expect(u.searchParams.get("utm_campaign")).toBe("gate0");
      expect(u.searchParams.get("utm_content")).toBe(ADS[i].id);
      // テスト流入の印（ohuro_test）を広告の URL に付けない
      expect(u.searchParams.has("ohuro_test")).toBe(false);
    }
    expect(new Set(urls.map((u) => u.searchParams.get("utm_content"))).size).toBe(ADS.length);
  });
  it("同じ LP に、広告ごとの UTM を付けて誘導する", () => {
    const urls = ADS.map((a) => landingUrl(a, "https://ohuro.example/"));
    expect(urls[0]).toBe("https://ohuro.example/?utm_source=instagram&utm_medium=paid_social&utm_campaign=gate0&utm_content=ad_a_v1");
    expect(new Set(urls.map((u) => u.split("?")[0])).size).toBe(1);
  });
  for (const ad of ADS) {
    it(`${ad.id}: 本文に「開発中」と「コンセプトイメージ」、公開日未定を明示している`, () => {
      expect(ad.primaryText).toContain("開発中");
      expect(ad.primaryText).toContain("コンセプトイメージ");
      expect(textOf(ad)).toMatch(/公開日[はも]?未定/);
    });
    it(`${ad.id}: 禁止表現を含まない`, () => {
      const t = textOf(ad);
      for (const [re, why] of BANNED) expect(t, why).not.toMatch(re);
    });
    it(`${ad.id}: 最後のシーンは登録への誘導`, () => {
      expect(ad.scenes.at(-1).art).toBe("cta");
    });
  }
  it("動画は 9:16（1080×1920）", () => {
    expect(VIDEO.width / VIDEO.height).toBeCloseTo(9 / 16);
  });
  it("出力する比率は 9:16（1080×1920）と 16:9（1920×1080）（Issue #102）", () => {
    const byLayout = Object.fromEntries(FORMATS.map((f) => [f.layout, f]));
    expect(byLayout.portrait).toMatchObject({ id: "1080x1920", width: 1080, height: 1920, label: "9:16" });
    expect(byLayout.landscape).toMatchObject({ id: "1920x1080", width: 1920, height: 1080, label: "16:9" });
    for (const f of FORMATS) expect(f.id).toBe(`${f.width}x${f.height}`);
    expect(new Set(FORMATS.map((f) => f.id)).size).toBe(FORMATS.length);
  });
});

describe("広告動画の声と音声（Issue #91・D-027）", () => {
  // 読み間違えた語だけをひらがなにした台本（ads.config.mjs のコメント）。画面の文字と同じ意味であることを、読みを揃えて確かめる
  const READINGS = [
    ["貯まる", "たまる"],
    ["受付中", "うけつけちゅう"],
    ["先延ばし", "さきのばし"],
    ["一歩", "いっぽ"],
  ];
  const normalize = (t) => {
    let x = t.replace(/[、。\s]/g, "").replace("2D", "");
    for (const [kanji, kana] of READINGS) x = x.replaceAll(kanji, kana);
    return x;
  };

  for (const ad of ADS) {
    it(`${ad.id}: 全場面に台本があり、画面の文字と同じ内容を読む`, () => {
      for (const scene of ad.scenes) {
        expect(scene.narration, scene.art).toMatch(/\S/);
        // 最後の場面は「おふろクエスト」と、補足（無料で事前登録受付中・公開日未定）のうち「事前登録受付中」を読む
        const screen = scene.art === "cta" ? `${scene.lines.join("")}事前登録受付中` : scene.lines.join("");
        expect(normalize(scene.narration)).toBe(normalize(screen));
      }
    });
    it(`${ad.id}: BGM の雰囲気が定義済み`, () => {
      expect(["bright", "night-to-bright"]).toContain(ad.music);
    });
  }

  it("A/B で同じ声・モデルを使う（声の違いを比較に混ぜない）", () => {
    expect(VOICE.model).toBe("eleven_v4");
    expect(VOICE.voiceId).toMatch(/^[A-Za-z0-9]{20}$/);
  });

  it("音量の目標は平均 -16 LUFS・最大 -1.5 dBTP 以下", () => {
    expect(AUDIO.loudnessLufs).toBe(-16);
    expect(AUDIO.truePeakDb).toBeLessThanOrEqual(-1.5);
  });

  it("保存した声は、いまの台本・声の設定で作ったもの（manifest と台本・ファイルが一致する）", () => {
    const manifest = JSON.parse(readFileSync(VOICE_MANIFEST, "utf8"));
    expect(manifest.model).toBe(VOICE.model);
    expect(manifest.voiceId).toBe(VOICE.voiceId);
    for (const ad of ADS) {
      for (const [i, scene] of ad.scenes.entries()) {
        const entry = manifest.files.find((e) => e.ad === ad.id && e.scene === i + 1);
        expect(entry, `${ad.id} 場面${i + 1}`).toBeDefined();
        expect(entry.text).toBe(scene.narration);
        expect(entry.file).toBe(voiceFile(ad.id, i));
        const path = join(VOICE_DIR, entry.file);
        expect(existsSync(path)).toBe(true);
        expect(createHash("sha256").update(readFileSync(path)).digest("hex")).toBe(entry.sha256);
      }
    }
    expect(manifest.files).toHaveLength(ADS.reduce((n, ad) => n + ad.scenes.length, 0));
  });
});
