import { expect, test } from "@playwright/test";
import { E2E } from "../../playwright.config";

// 写真チェックの精度をまとめて測る画面（Issue #77・G1-5、#39・G1-3）。実際のモデル（EfficientNet-Lite0）で判定する。
// 画像は人物を含まない、テストの中で描いた模様だけを使う。

/** ブラウザの中で模様の PNG を描く（ファイルはリポジトリに置かない） */
async function drawPattern(page: import("@playwright/test").Page, seed: number): Promise<Buffer> {
  const b64 = await page.evaluate((s) => {
    const c = document.createElement("canvas");
    c.width = 320;
    c.height = 240;
    const x = c.getContext("2d")!;
    x.fillStyle = ["#f4f1e8", "#2f6f8f", "#c8553d"][s % 3]!;
    x.fillRect(0, 0, 320, 240);
    for (let i = 0; i < 12; i++) {
      x.fillStyle = (i + s) % 2 ? "#d9cfb8" : "#ffffff";
      x.fillRect(40 + (s % 3) * 30, 30 + i * 15, 240 - (s % 3) * 60, 12);
    }
    return c.toDataURL("image/png").split(",")[1]!;
  }, seed);
  return Buffer.from(b64, "base64");
}

test.describe("写真チェックの精度をまとめて測る（G1-5）", () => {
  test("複数の写真を端末内で判定して区分ごとに集計し、画像を外に送らず、何も残さない", async ({ page }) => {
    const origin = new URL(E2E.baseUrl).origin;
    const requests: { url: string; method: string; body: number }[] = [];
    page.on("request", (r) => requests.push({ url: r.url(), method: r.method(), body: r.postDataBuffer()?.length ?? 0 }));

    const res = await page.goto("/lab/photo-eval");
    expect(res?.status()).toBe(200);
    expect(res?.headers()["content-security-policy"]).toContain("connect-src 'self'");
    await expect(page.getByText("人や体が写った写真は選ばないでください")).toBeVisible();
    await expect(page.getByText("精度を保証するものではありません")).toBeVisible();

    const imgs = await Promise.all([0, 1, 2].map((s) => drawPattern(page, s)));
    const before = requests.length;

    await page.getByTestId("eval-towel-plain").setInputFiles([
      { name: "a.png", mimeType: "image/png", buffer: imgs[0]! },
      { name: "b.png", mimeType: "image/png", buffer: imgs[1]! },
    ]);
    await expect(page.getByTestId("eval-count-towel-plain")).toContainText("判定した枚数: 2 枚", { timeout: 45_000 });
    await page.getByTestId("eval-not-towel").setInputFiles([{ name: "c.png", mimeType: "image/png", buffer: imgs[2]! }]);
    await expect(page.getByTestId("eval-count-not-towel")).toContainText("判定した枚数: 1 枚", { timeout: 45_000 });

    // 区分ごとの枚数と、目標枚数に満たない「仮」の表示
    const summary = page.getByTestId("eval-summary");
    await expect(summary).toBeVisible();
    await expect(page.getByTestId("eval-row-towel-plain").first()).toContainText("2");
    await expect(page.getByTestId("eval-row-towel-plain").first()).toContainText("（仮）");
    await expect(page.getByTestId("eval-row-towel-patterned").first()).toContainText("—");
    await expect(page.getByTestId("eval-timing")).toContainText("3 枚");
    await expect(page.getByTestId("eval-sweep")).toBeVisible();

    // 判定の間の通信は、自分のオリジンからの読み込み（GET・本文なし）だけ
    const during = requests.slice(before);
    expect(during.length).toBeGreaterThan(0);
    for (const r of during) {
      expect(new URL(r.url).origin, r.url).toBe(origin);
      expect(r.method, r.url).toBe("GET");
      expect(r.body, r.url).toBe(0);
    }

    // CSV には数値だけ（ファイル名・画像は入らない）
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("eval-download").click()]);
    const csv = await (await download.createReadStream()).toArray().then((chunks) => Buffer.concat(chunks).toString("utf8"));
    const lines = csv.trim().split("\n");
    expect(lines).toHaveLength(5);
    expect(lines[1]).toBe("no,category,bath_towel_score,combined_score,passed_combined,passed_bath_towel_only,classify_ms");
    expect(csv).not.toMatch(/a\.png|b\.png|c\.png|base64|data:/);

    // 端末にも残さない（保存場所が空で、canvas も DOM にない）
    const stored = await page.evaluate(async () => ({
      local: localStorage.length,
      session: sessionStorage.length,
      idb: typeof indexedDB.databases === "function" ? (await indexedDB.databases()).length : 0,
      caches: "caches" in self ? (await caches.keys()).length : 0,
      canvases: document.querySelectorAll("canvas").length,
    }));
    expect(stored).toEqual({ local: 0, session: 0, idb: 0, caches: 0, canvases: 0 });

    // 「結果を消す」で数値も消える
    await page.getByTestId("eval-clear").click();
    await expect(page.getByTestId("eval-summary")).toHaveCount(0);
    await expect(page.getByTestId("eval-count-towel-plain")).toContainText("判定した枚数: 0 枚");
  });
});
