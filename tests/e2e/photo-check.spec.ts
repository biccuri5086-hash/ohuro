import { expect, test } from "@playwright/test";
import { E2E } from "../../playwright.config";

// 写真チェックの試作（Issue #38・G1-2）。実際のモデル（EfficientNet-Lite0）で判定する。
// 画像は人物を含まない、テストの中で描いた模様だけを使う。

/** ブラウザの中で模様の PNG を描く（ファイルはリポジトリに置かない） */
async function drawPattern(page: import("@playwright/test").Page, seed: number): Promise<Buffer> {
  const b64 = await page.evaluate((s) => {
    const c = document.createElement("canvas");
    c.width = 320;
    c.height = 240;
    const x = c.getContext("2d")!;
    x.fillStyle = s === 0 ? "#f4f1e8" : "#2f6f8f";
    x.fillRect(0, 0, 320, 240);
    for (let i = 0; i < 12; i++) {
      x.fillStyle = (i + s) % 2 ? "#d9cfb8" : "#ffffff";
      x.fillRect(40 + s * 30, 30 + i * 15, 240 - s * 60, 12);
    }
    return c.toDataURL("image/png").split(",")[1]!;
  }, seed);
  return Buffer.from(b64, "base64");
}

test.describe("写真チェックの試作（G1-2）", () => {
  test("端末内で判定して結果を表示し、画像を外に送らず、何も残さない", async ({ page }) => {
    const origin = new URL(E2E.baseUrl).origin;
    const requests: { url: string; method: string; body: number }[] = [];
    page.on("request", (r) => requests.push({ url: r.url(), method: r.method(), body: r.postDataBuffer()?.length ?? 0 }));

    const res = await page.goto("/lab/photo-check");
    expect(res?.status()).toBe(200);
    expect(res?.headers()["content-security-policy"]).toContain("connect-src 'self'");
    await expect(page.getByText("人や体は写さないでください")).toBeVisible();
    await expect(page.getByText("入浴したことの証明にはなりません")).toBeVisible();

    const first = await drawPattern(page, 0);
    const second = await drawPattern(page, 1);
    const before = requests.length;

    await page.getByTestId("before-file").setInputFiles({ name: "a.png", mimeType: "image/png", buffer: first });
    await expect(page.getByTestId("photo-result").first()).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("photo-result").first()).toContainText("判定にかかった時間");
    await expect(page.getByTestId("photo-result").first()).toContainText("タオルらしさ（近いものの合計）");

    await page.getByTestId("after-file").setInputFiles({ name: "b.png", mimeType: "image/png", buffer: second });
    await expect(page.getByTestId("compare-result")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("compare-result")).toContainText("違う写真と判断しました");

    // 判定の間の通信は、自分のオリジンからの読み込み（GET・本文なし）だけ
    const during = requests.slice(before);
    expect(during.length).toBeGreaterThan(0);
    for (const r of during) {
      expect(new URL(r.url).origin, r.url).toBe(origin);
      expect(r.method, r.url).toBe("GET");
      expect(r.body, r.url).toBe(0);
    }
    // 判定用のファイルは自分のオリジンから読む
    expect(during.some((r) => r.url.endsWith("/lab/models/efficientnet_lite0_int8.tflite"))).toBe(true);
    expect(during.some((r) => r.url.endsWith("/lab/mediapipe/wasm/vision_wasm_internal.wasm"))).toBe(true);

    // 端末にも残さない（保存場所が空で、canvas も DOM にない）
    const stored = await page.evaluate(async () => ({
      local: localStorage.length,
      session: sessionStorage.length,
      idb: typeof indexedDB.databases === "function" ? (await indexedDB.databases()).length : 0,
      caches: "caches" in self ? (await caches.keys()).length : 0,
      canvases: document.querySelectorAll("canvas").length,
    }));
    expect(stored).toEqual({ local: 0, session: 0, idb: 0, caches: 0, canvases: 0 });
  });

  test("外部への通信は CSP で止まる（MediaPipe の利用状況の送信を想定）", async ({ page }) => {
    await page.goto("/lab/photo-check");
    const outcome = await page.evaluate(async () => {
      const violations: string[] = [];
      document.addEventListener("securitypolicyviolation", (e) => violations.push(e.effectiveDirective));
      let sent = false;
      try {
        await fetch("https://example.com/", { method: "POST", body: "x", mode: "no-cors" });
        sent = true;
      } catch {
        sent = false;
      }
      await new Promise((r) => setTimeout(r, 100));
      return { sent, violations };
    });
    expect(outcome.sent).toBe(false);
    expect(outcome.violations).toContain("connect-src");
  });
});
