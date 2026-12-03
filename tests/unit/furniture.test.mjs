import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const ledger = JSON.parse(readFileSync("art/furniture.json", "utf8"));
const files = readdirSync("src/assets/furniture").filter((f) => f.endsWith(".webp"));
const sha = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
const page = readFileSync("src/app/page.tsx", "utf8");
const css = readFileSync("src/app/globals.css", "utf8");
const intro = readFileSync("src/components/lp/NorenIntro.tsx", "utf8");
const comp = readFileSync("src/components/lp/Furniture.tsx", "utf8");

describe("画像生成 AI の家具画像の台帳（Issue #66・D-015・D-018）", () => {
  it("置き場所の画像はすべて台帳に記録され、ハッシュが一致する", () => {
    expect(files.sort()).toEqual(ledger.furniture.map((f) => `${f.id}.webp`).sort());
    for (const f of ledger.furniture) expect(sha(f.file), f.id).toBe(f.sha256);
  });

  it("出所（サービス・生成した人・受け取った日・元の画像のハッシュ）と加工内容を記録している", () => {
    for (const f of ledger.furniture) {
      expect(f.source.service).toContain("ChatGPT");
      expect(f.source.generatedBy).toBeTruthy();
      expect(f.source.generatedAt).toBeTruthy();
      expect(f.source.receivedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(f.source.originalSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(f.processing).toBeTruthy();
    }
    expect(ledger.termsCheck.status).toBeTruthy();
  });

  it("画像は 1 枚 120KB 以下に収めている", () => {
    for (const f of files) expect(readFileSync(`src/assets/furniture/${f}`).length).toBeLessThanOrEqual(120 * 1024);
  });

  it("台帳の画像はすべてコンポーネントから読み込まれ、代替テキストで開発中のコンセプトであることを示す", () => {
    for (const f of ledger.furniture) {
      const src = f.id.startsWith("noren-") ? intro : comp;
      expect(src, f.id).toContain(`@/assets/furniture/${f.id}.webp`);
    }
    expect(comp).toContain("開発中のコンセプト");
  });
});

describe("LP の見た目（Issue #66 案B）", () => {
  it("家具の画像と、初回だけの開始演出を使う", () => {
    expect(page).toContain("FurnitureImage");
    expect(page).toContain("<NorenIntro />");
    expect(page).not.toContain("RoomIllustration");
    // ファーストビューの場面は、まとめて 1 つの画像として説明する
    expect(page).toMatch(/className="bath" role="img" aria-label="[^"]*開発中のコンセプト[^"]*"/);
  });

  it("開始演出は読み上げず、動きを減らす設定では出さない", () => {
    expect(intro).toContain('aria-hidden="true"');
    const reduce = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduce).toMatch(/\.nr-intro\s*\{\s*display:\s*none;/);
    expect(intro).toContain('matchMedia("(prefers-reduced-motion: reduce)")');
  });

  it("2 回目以降は出さない（端末に「見た」印だけを残し、描画前に隠す）", () => {
    expect(intro).toContain('SEEN_KEY = "ohuro_noren_seen"');
    expect(intro).toMatch(/localStorage\.setItem\(SEEN_KEY, "1"\)/);
    expect(intro).toContain("HIDE_IF_SEEN");
    // 保存できない環境でも例外で止まらない
    expect(intro).toMatch(/try\s*\{[\s\S]*localStorage\.setItem/);
  });

  it("動きは ANIMATION_SPEC の演出（3 秒以内・スキップ可）に収め、JavaScript がなくても消える", () => {
    const num = (k) => Number(intro.match(new RegExp(`${k}: (\\d+)`))[1]);
    const total = num("delayMs") + num("durationMs");
    expect(total).toBeGreaterThanOrEqual(200);
    expect(total).toBeLessThanOrEqual(3000);
    const run = css.match(/\.nr-intro\.nr-run\s*\{\s*animation: nr-out-run ([\d.]+)s ease ([\d.]+)s forwards;/);
    // 布が動き終わってから消え始め、全体で 3 秒以内
    expect(Number(run[2]) * 1000).toBeGreaterThanOrEqual(total);
    expect(Number(run[1]) + Number(run[2])).toBeLessThanOrEqual(3);
    expect(intro).toContain('onClick={() => setDone(true)}');
    expect(css).toMatch(/\.nr-intro\s*\{[^}]*animation: nr-out [\d.]+s ease [\d.]+s forwards;/);
    expect(css).toMatch(/@keyframes nr-out\s*\{\s*to\s*\{\s*opacity: 0;\s*visibility: hidden;/);
  });

  it("保険の消え方が始まった後には動かし始めない（のれんが消えてから再び現れない）", () => {
    const fallback = Number(css.match(/\.nr-intro\s*\{[^}]*animation: nr-out [\d.]+s ease ([\d.]+)s forwards;/)[1]) * 1000;
    const latest = Number(intro.match(/LATEST_START_MS = (\d+)/)[1]);
    expect(latest).toBeLessThan(fallback);
    expect(intro).toMatch(/performance\.now\(\) > LATEST_START_MS/);
  });

  it("端末に残す印は、プライバシーポリシーと DATA_HANDLING に書いてある", () => {
    const privacy = readFileSync("src/app/privacy/page.tsx", "utf8");
    expect(privacy).toContain("localStorage");
    expect(privacy).toContain("送信せず");
    expect(readFileSync("DATA_HANDLING.md", "utf8")).toContain("ohuro_noren_seen");
  });
});
