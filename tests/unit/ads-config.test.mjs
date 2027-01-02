import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ADS, AUDIO, FORMATS, landingUrl, LP_URL, thumbnailFile, VIDEO, videoFile, VOICE } from "../../scripts/ads/ads.config.mjs";
import { SCENE_COUNT } from "../../scripts/ads/synth-audio.mjs";
import { VOICE_DIR, VOICE_MANIFEST, sameVoiceSettings, voiceFile } from "../../scripts/ads/voice-files.mjs";

// 声で読ませる文（narration）も表現ルールの対象にする（Issue #91）
const textOf = (ad) =>
  [ad.headline, ad.primaryText, ad.cta, ...ad.scenes.flatMap((s) => [...s.lines, s.sub ?? "", s.note ?? "", s.foot ?? "", s.narration ?? ""])].join("\n");

// 広告表現のルール（docs/legal/GATE0_LEGAL_CHECKLIST.md 4〜5章）を機械的に確認する。網羅的ではない
const BANNED = [
  [/あなたは|あなたも|君は/, "受け手の属性・状態を決めつける表現"],
  [/効果|治る|治す|改善され|健康|医学|科学的|ストレス|うつ|ADHD/, "効果・医学的な示唆"],
  [/No\.?\s?1|ナンバーワン|ランキング|満足度|口コミ|レビュー|万人|ダウンロード数/, "存在しない実績・評価"],
  [/今すぐダウンロード|App Store|Google Play|配信中|リリース済み/, "ストア公開済みに見せる表現"],
  [/必ず|絶対|確実/, "断定・誇張"],
  // 事前登録特典（Issue #150）: 特典を確約したり、焦らせたりする言い方をしない。「プレゼント予定」と書く
  [/もらえます|もらえる(?!予定)|全員|先着|期間限定|数量限定|今だけ|今なら|残りわずか|急いで|二度と|ここでしか|今しか/, "特典の確約・煽りの表現"],
  // 未検証の行動変容を断定する言い方（Codex 指摘 PR #18）。「変えたい」「変えることを目指す」のような目標表現は可
  [/(?:変える|変わる|変えます|変わります|なくなる|なくせる|解消)(?:[。、！!）)]|$)/m, "行動変容・効果の断定"],
];

describe("広告素材の定義（G0-7）", () => {
  it("A/B の v1（配信中の記録）と、事前登録特典入りの v2 で、識別子が UTM の規則に沿い重複しない", () => {
    expect(ADS.map((a) => a.id)).toEqual(["ad_a_v1", "ad_b_v1", "ad_a_v2", "ad_b_v2"]);
    for (const ad of ADS) {
      expect(ad.utm.utm_content).toBe(ad.id);
      const { utm_source, utm_term, ...fixed } = ad.utm;
      for (const v of Object.values(fixed)) expect(v).toMatch(/^[A-Za-z0-9_.-]{1,100}$/);
      // 媒体と配信面は Meta の動的パラメータ（Issue #282）
      expect([utm_source, utm_term]).toEqual(["{{site_source_name}}", "{{placement}}"]);
    }
  });
  it("遷移先は本番の LP（ohuro-quest.com）で、広告ごとに utm_content が違う（Issue #47）", () => {
    expect(LP_URL).toBe("https://ohuro-quest.com/");
    const urls = ADS.map((a) => new URL(landingUrl(a)));
    for (const [i, u] of urls.entries()) {
      expect(u.origin).toBe("https://ohuro-quest.com");
      expect(u.pathname).toBe("/");
      expect(u.searchParams.get("utm_source")).toBe("{{site_source_name}}");
      expect(u.searchParams.get("utm_term")).toBe("{{placement}}");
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
    expect(urls[0]).toBe("https://ohuro.example/?utm_source={{site_source_name}}&utm_medium=paid_social&utm_campaign=gate0&utm_content=ad_a_v1&utm_term={{placement}}");
    expect(new Set(urls.map((u) => u.split("?")[0])).size).toBe(1);
  });
  it("動的パラメータの波かっこをエンコードせず、copy.md の遷移先 URL と一致する（Issue #282）", () => {
    for (const ad of ADS) {
      expect(landingUrl(ad)).not.toMatch(/%7B|%7D/i);
      expect(readFileSync(`marketing/ads/${ad.id}/copy.md`, "utf8")).toContain(`遷移先 URL: \`${landingUrl(ad)}\``);
    }
    expect(landingUrl({ utm: { utm_content: "a{b}&c" } })).toContain("utm_content=a%7Bb%7D%26c"); // ほかの値はエンコードしたまま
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
      expect(ad.scenes.at(-1).art).toMatch(/^cta/);
    });
  }
  // 事前登録特典入りの v2（Issue #150）
  const v2 = ADS.filter((a) => a.bonus);
  it("v2 は v1 と別の utm_content で、v1 の文言・素材を書き換えていない", () => {
    expect(v2.map((a) => a.id)).toEqual(["ad_a_v2", "ad_b_v2"]);
    const v1 = ADS.filter((a) => !a.bonus);
    expect(v1.map((a) => a.id)).toEqual(["ad_a_v1", "ad_b_v1"]);
    expect(v1.map((a) => a.music)).toEqual(["bright", "night-to-bright"]);
    expect(v1.every((a) => a.scenes.length === 5)).toBe(true);
    expect(new Set(ADS.map((a) => a.utm.utm_content)).size).toBe(ADS.length);
  });
  for (const ad of v2) {
    it(`${ad.id}: 特典は「プレゼント予定」と書き、内容・受け取り方は公開時に知らせる・変更の可能性があると明記する`, () => {
      const t = textOf(ad);
      expect(ad.headline).toContain("予定");
      expect(ad.primaryText).toContain("プレゼントする予定");
      expect(ad.primaryText).toContain("公開時にお知らせ");
      expect(ad.primaryText).toContain("変更になる場合");
      // 配信停止・登録データの削除をした人は受け取れない（所有者が 2026-12-13 に決定。D-150-1）
      expect(ad.primaryText).toContain("配信停止・登録データの削除をした方は受け取れません");
      expect(ad.primaryText).toContain("あさひぎつね");
      expect(ad.primaryText).toContain("10連");
      // 特典の場面は、画面にも「予定」と「変更する場合」を出す。最後の場面の注記に「公開時にお知らせ」を出す
      const bonusScenes = ad.scenes.filter((s) => s.art === "bonus");
      expect(bonusScenes.length).toBe(1);
      for (const s of bonusScenes) {
        expect(s.lines.join(""), s.art).toContain("プレゼント予定");
        expect(s.note, s.art).toContain("変更する場合");
      }
      expect(ad.scenes.at(-1).foot).toContain("公開時にお知らせ");
      // 構成: 最後に「限定お湯わらし」と「無料の 10 連ガチャ」のプレゼント予定を 1 つの場面で（2 枚の絵を同時に）見せてから、登録の場面で終わる（所有者の指定 2026-12-13）
      expect(ad.scenes.slice(-2).map((s) => s.art)).toEqual(["bonus", "cta-bonus"]);
      const bonusText = ad.scenes.at(-2).lines.join("");
      expect(bonusText).toContain("限定お湯わらし");
      expect(bonusText).toContain("10連ガチャ");
      expect(t).not.toMatch(/PWA/);
    });
    it(`${ad.id}: 特典の場面の文字が、特典を確約しない・属性を決めつけない（自動確認）`, () => {
      for (const s of ad.scenes) expect([...s.lines, s.sub ?? "", s.note ?? "", s.foot ?? ""].join("")).not.toMatch(/もらえ|全員|先着|限定配布中/);
    });
  }

  it("動画は 9:16（1080×1920）", () => {
    expect(VIDEO.width / VIDEO.height).toBeCloseTo(9 / 16);
  });
});

describe("比率ごとの動画（Issue #99・#102）", () => {
  // PNG の幅と高さ（IHDR）を読む
  const pngSize = (path) => {
    const b = readFileSync(path);
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  };

  it("リール・ストーリーズ用の 9:16、フィード用の 4:5、横長用の 16:9 を作る", () => {
    expect(FORMATS.map((f) => f.id)).toEqual(["9x16", "4x5", "16x9"]);
    for (const f of FORMATS) {
      const [w, h] = f.id.split("x").map(Number);
      expect(f.width / f.height, f.id).toBeCloseTo(w / h);
    }
    expect(FORMATS[0]).toMatchObject({ width: VIDEO.width, height: VIDEO.height });
    expect(FORMATS[1]).toMatchObject({ width: 1080, height: 1350 });
    expect(FORMATS[2]).toMatchObject({ width: 1920, height: 1080 });
  });

  it("どの比率でも、表示・絵・文字・注記の順に重ならず、枠（内側 46px）の中に収まる", () => {
    for (const f of FORMATS.filter((f) => !f.layout.side)) {
      const p = f.layout;
      expect(p.badgeTop, f.id).toBeGreaterThanOrEqual(46);
      expect(p.artTop, f.id).toBeGreaterThan(p.badgeTop + 70);
      expect(p.textTop, f.id).toBeGreaterThanOrEqual(p.artTop + p.artHeight);
      expect(p.artWidth, f.id).toBeLessThanOrEqual(f.width - 2 * 46);
      // 注記（34px の 1 行）が枠の下端より上で終わる
      expect(p.footTop + 41, f.id).toBeLessThanOrEqual(f.height - 46);
    }
  });

  it("16:9 は左に絵・右に文字で、重ならず枠（内側 46px）の中に収まる（Issue #102）", () => {
    const f = FORMATS.find((x) => x.id === "16x9");
    const p = f.layout;
    expect(p.side).toBe(true);
    expect(p.badgeTop).toBeGreaterThanOrEqual(46);
    expect(p.artTop).toBeGreaterThan(p.badgeTop + 70);
    expect(p.artLeft).toBeGreaterThanOrEqual(46);
    expect(p.artTop + p.artHeight).toBeLessThanOrEqual(f.height - 46);
    expect(p.textLeft).toBeGreaterThanOrEqual(p.artLeft + p.artWidth);
    expect(p.textRight).toBeGreaterThanOrEqual(46);
    expect(p.textTop).toBeGreaterThanOrEqual(p.badgeTop + 70);
    expect(p.footBottom).toBeGreaterThanOrEqual(46);
  });

  it("広告 A の画面の文字に「2D」を入れない（所有者の依頼 2026-12-09。声の台本と画面の文字をそろえる）", () => {
    for (const ad of ADS.filter((a) => a.id.startsWith("ad_a_"))) {
      expect(ad.scenes.flatMap((s) => s.lines).join(""), ad.id).not.toContain("2D");
    }
  });

  for (const ad of ADS) {
    it(`${ad.id}: 比率ごとの動画とサムネイルがあり、サムネイルの大きさが比率と合う`, () => {
      for (const f of FORMATS) {
        const dir = join("marketing", "ads", ad.id, "upload");
        expect(existsSync(join(dir, videoFile(f))), videoFile(f)).toBe(true);
        expect(pngSize(join(dir, thumbnailFile(f))), f.id).toEqual({ width: f.width, height: f.height });
      }
    });
  }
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
    let x = t.replace(/[、。\s]/g, "");
    for (const [kanji, kana] of READINGS) x = x.replaceAll(kanji, kana);
    return x;
  };

  for (const ad of ADS) {
    it(`${ad.id}: 全場面に台本があり、画面の文字と同じ内容を読む`, () => {
      for (const scene of ad.scenes) {
        expect(scene.narration, scene.art).toMatch(/\S/);
        // 最後の場面は「おふろクエスト」と、補足（無料で事前登録受付中・公開日未定）のうち「事前登録受付中」を読む
        const screen = scene.art.startsWith("cta") ? `${scene.lines.join("")}事前登録受付中` : scene.lines.join("");
        expect(normalize(scene.narration)).toBe(normalize(screen));
      }
    });
    it(`${ad.id}: BGM の雰囲気が定義済み`, () => {
      expect(["bright", "night-to-bright", "bright-bonus", "night-to-bright-bonus"]).toContain(ad.music);
      expect(SCENE_COUNT[ad.music], ad.id).toBe(ad.scenes.length);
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

  it("声の設定（モデル・声・設定値・seed）が 1 つでも違えば、保存済みの声を使い回さない（--changed-only。Issue #101）", () => {
    const manifest = JSON.parse(readFileSync(VOICE_MANIFEST, "utf8"));
    expect(sameVoiceSettings(manifest, VOICE)).toBe(true);
    expect(sameVoiceSettings({ ...manifest, model: "other_model" }, VOICE)).toBe(false);
    expect(sameVoiceSettings({ ...manifest, voiceId: "other_voice" }, VOICE)).toBe(false);
    expect(sameVoiceSettings({ ...manifest, seed: (VOICE.seed ?? 0) + 1 }, VOICE)).toBe(false);
    expect(sameVoiceSettings({ ...manifest, settings: { ...VOICE.settings, stability: 0.1 } }, VOICE)).toBe(false);
    expect(sameVoiceSettings(undefined, VOICE)).toBe(false);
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
