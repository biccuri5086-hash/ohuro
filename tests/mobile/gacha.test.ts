import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// アプリのガチャ画面（Issue #398）の検査。mobile/ の TypeScript は読み込まず、文字列として確かめる（tests/mobile/shop.test.ts と同じ）。
// 文言と操作の流れは tests/unit/app-gacha.test.ts、DB の規則は tests/db/gacha-app.test.ts・free-gacha.test.ts で確かめる。

const root = process.cwd();
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const screen = read("mobile/src/screens/GachaScreen.tsx");
const lib = read("src/lib/app/gacha.ts");
const code = (screen + lib).replace(/^\s*(\/\/|\*|\/\*\*).*$/gm, "");

describe("行き方と言い方", () => {
  it("「ガチャ」タブから開く。最初は「おふろ」のままで、入浴の画面からは誘わない", () => {
    const app = read("mobile/App.tsx");
    expect(app).toContain('label="ガチャ"');
    expect(app).toMatch(/useState<Tab>\("bath"\)/);
    expect(read("mobile/src/screens/BathScreen.tsx")).not.toMatch(/ガチャ|gacha/i);
  });

  it("急がせる・あおる言い方をしない", () => {
    for (const word of ["残りわずか", "期間限定", "お得", "今だけ", "今すぐ", "急い", "確率アップ", "チャンス", "当たりやすい", "残念", "もう一回引"]) {
      expect(code).not.toContain(word);
    }
  });
});

describe("サーバーの抽選を表示するだけ", () => {
  it("端末で抽選せず、費用と率を写して持たない。表に書き込まない", () => {
    expect(screen).not.toMatch(/Math\.random|getRandomValues|GACHA_SETTINGS|lib\/game\/gacha/);
    expect(code).not.toMatch(/GACHA_SETTINGS|\b10000\b|(singleCost|tenCost|exchange\w+)\s*[:=]\s*\d/);
    expect(screen).not.toMatch(/\.(insert|update|upsert)\(|\)\s*\.delete\(/);
  });

  it("呼ぶのは本人用の関数だけで、利用者の id は送らない", () => {
    expect([...screen.matchAll(/\.rpc\("([a-z_]+)"\)/g)].map((m) => m[1])).toEqual(["my_gacha_status", "my_coin_balance"]);
    expect(screen).toContain("supabase.rpc(call.fn, call.args)");
    expect(lib).not.toMatch(/p_user_id|"(pull_gacha|exchange_gacha_item|claim_gacha_pity)"/);
    expect(screen).toMatch(/\.from\("user_items"\)\.select\("item_id"\)\.eq\("user_id", userId\)/);
  });

  it("送る前に同じキーを残し、結果が分かったときだけ捨てる。結果が分からない間は新しい操作を止める", () => {
    expect(screen.indexOf("unresolved.set(userId, sent)")).toBeLessThan(screen.indexOf("await runGachaAttempt("));
    expect(screen).toContain("if (result.settled) unresolved.delete(userId);");
    expect(screen).toContain("useState(singleFlight)");
    expect(screen).toContain("const blocked = busy || loadFailed || left !== null;");
    expect(screen).toContain("同じ内容でもう一度送る");
  });
});

describe("演出とアクセシビリティ", () => {
  it("演出は約 5 秒以内で、飛ばせる。動きを減らす設定では出さない", () => {
    const ms = [...screen.matchAll(/const (?:SHAKE|DROP)_MS = (\d+);/g)].map((m) => Number(m[1]));
    expect(ms).toHaveLength(2);
    expect(ms[0]! + ms[1]!).toBeLessThanOrEqual(5000);
    expect(screen).toContain('label="演出を飛ばす"');
    expect(screen).toContain("isReduceMotionEnabled");
  });

  it("送信中でも閉じられる。文字の拡大を止めない", () => {
    expect(screen).toContain("onRequestClose={onClose}");
    expect(screen).toContain("accessibilityViewIsModal");
    expect(screen).not.toMatch(/allowFontScaling|maxFontSizeMultiplier|numberOfLines/);
  });
});

describe("絵（D-397-1）", () => {
  it("台帳とハッシュが一致し、1 枚 300KB 以下で、参考の完成イメージは入れない", () => {
    const manifest = JSON.parse(read("mobile/assets/gacha/manifest.json")) as { id: string; asset: string; sha256: string; source: string }[];
    const art = read("mobile/src/shared/gachaArt.ts");
    expect(manifest.map((m) => m.id).sort()).toEqual(["background", "ball-star1", "ball-star2", "ball-star3", "machine"]);
    for (const entry of manifest) {
      expect(createHash("sha256").update(readFileSync(join(root, entry.asset))).digest("hex")).toBe(entry.sha256);
      expect(statSync(join(root, entry.asset)).size).toBeLessThanOrEqual(300 * 1024);
      expect(art).toContain(`require("../../${entry.asset.replace("mobile/", "")}")`);
      expect(entry.source).not.toContain("bcfb1c45");
    }
  });
});
