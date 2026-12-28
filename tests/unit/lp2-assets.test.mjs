import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// 新LP（/yado）用の画像（所有者が ChatGPT で生成）の台帳 art/lp2.json と、置き場所 src/assets/lp2 の突き合わせ。
const ledger = JSON.parse(readFileSync("art/lp2.json", "utf8"));
const files = readdirSync("src/assets/lp2").filter((f) => f.endsWith(".webp"));
const sha = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");

describe("新LPの画像の台帳（art/lp2.json）", () => {
  it("置き場所の画像はすべて台帳に記録され、ハッシュが一致する", () => {
    // src/assets/lp2 の画像はすべて台帳にある（共有用の画像など、別の場所に置くものは下の存在・ハッシュの検査で見る）
    const inLp2 = ledger.assets.filter((a) => a.file.startsWith("src/assets/lp2/"));
    expect(files.sort()).toEqual(inLp2.map((a) => `${a.id}.webp`).sort());
    for (const a of ledger.assets) {
      expect(existsSync(a.file), a.id).toBe(true);
      expect(sha(a.file), a.id).toBe(a.sha256);
    }
  });

  it("出所・受け取った日・加工内容を記録し、未確認の項目は「未記録」と書いている", () => {
    for (const a of ledger.assets) {
      expect(a.source.service).toContain("ChatGPT");
      expect(a.source.receivedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(a.processing).toBeTruthy();
    }
    expect(ledger.termsCheck.status).toContain("未実施");
  });

  it("1枚あたり 300 KB 以下（LP の表示を重くしない）", () => {
    for (const a of ledger.assets) expect(a.bytes, a.id).toBeLessThanOrEqual(300 * 1024);
  });
});
