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

  test("自分のタオルの登録（#86）: 特徴の数値だけを端末に残し、外に送らず、消せる", async ({ page }) => {
    const origin = new URL(E2E.baseUrl).origin;
    const requests: { url: string; method: string; body: number }[] = [];
    page.on("request", (r) => requests.push({ url: r.url(), method: r.method(), body: r.postDataBuffer()?.length ?? 0 }));

    await page.goto("/lab/photo-check");
    await expect(page.getByTestId("profile-count")).toHaveText("まだ登録していません");
    // 画面を開いただけでは何も残さない
    expect(await page.evaluate(() => localStorage.length)).toBe(0);

    const towel = await drawPattern(page, 0);
    const other = await drawPattern(page, 1);
    const before = requests.length;

    await page.getByTestId("profile-file").setInputFiles({ name: "t.png", mimeType: "image/png", buffer: towel });
    await expect(page.getByTestId("profile-count")).toContainText("登録済み: 1 回", { timeout: 45_000 });

    // 残したのは決まったキーの、数値の並びだけ（画像・Base64 なし）
    const stored = await page.evaluate(() => ({
      keys: Object.keys(localStorage),
      raw: localStorage.getItem("ohuro_lab_towel_profile") ?? "",
      session: sessionStorage.length,
      canvases: document.querySelectorAll("canvas").length,
    }));
    expect(stored.keys).toEqual(["ohuro_lab_towel_profile"]);
    expect(stored.session).toBe(0);
    expect(stored.canvases).toBe(0);
    expect(stored.raw).not.toMatch(/data:|base64|image\//i);
    const profile = JSON.parse(stored.raw);
    expect(Object.keys(profile).sort()).toEqual(["items", "model", "v"]);
    expect(profile.items).toHaveLength(1);
    expect(profile.items[0].length).toBeGreaterThan(0);
    expect(profile.items[0].length).toBeLessThanOrEqual(1280);
    expect(profile.items[0].every((x: unknown) => typeof x === "number")).toBe(true);

    // 再読み込みしても登録が残る
    await page.reload();
    await expect(page.getByTestId("profile-count")).toContainText("登録済み: 1 回");

    // 登録したのと同じ画像は「登録したタオルに近い」、違う模様は近さが低い
    await page.getByTestId("before-file").setInputFiles({ name: "a.png", mimeType: "image/png", buffer: towel });
    await expect(page.getByTestId("profile-similarity").first()).toBeVisible({ timeout: 45_000 });
    // 登録との比較にかかった時間も、判定の時間とは別に出す（準備の時間を含まない）
    await expect(page.getByTestId("profile-ms").first()).toHaveText(/^\d+ ms$/);
    await expect(page.getByTestId("photo-result").first()).toContainText("判定にかかった時間（比較を除く）");
    const same = Number((await page.getByTestId("profile-similarity").first().textContent())?.replace("%", ""));
    expect(same).toBeGreaterThanOrEqual(90);
    await page.getByTestId("after-file").setInputFiles({ name: "b.png", mimeType: "image/png", buffer: other });
    await expect(page.getByTestId("profile-similarity")).toHaveCount(2, { timeout: 45_000 });
    const diff = Number((await page.getByTestId("profile-similarity").nth(1).textContent())?.replace("%", ""));
    expect(diff).toBeLessThan(same);

    // 登録と判定の間の通信は、自分のオリジンからの読み込み（GET・本文なし）だけ
    const during = requests.slice(before);
    for (const r of during) {
      expect(new URL(r.url).origin, r.url).toBe(origin);
      expect(r.method, r.url).toBe("GET");
      expect(r.body, r.url).toBe(0);
    }
    expect(requests.some((r) => r.url.endsWith("/lab/models/mobilenet_v3_small_embedder.tflite"))).toBe(true);

    // 「登録を消す」で端末から消える
    await page.getByTestId("profile-clear").click();
    await expect(page.getByTestId("profile-count")).toHaveText("まだ登録していません");
    expect(await page.evaluate(() => localStorage.length)).toBe(0);
  });

  test("判定の間違いの報告（#87）: 押さなくても進め、押すと判定結果だけを端末に残し、消せる", async ({ page }) => {
    const origin = new URL(E2E.baseUrl).origin;
    const requests: { url: string; method: string; body: number }[] = [];
    page.on("request", (r) => requests.push({ url: r.url(), method: r.method(), body: r.postDataBuffer()?.length ?? 0 }));

    await page.goto("/lab/photo-check");
    const first = await drawPattern(page, 0);
    const second = await drawPattern(page, 1);
    const before = requests.length;

    await page.getByTestId("before-file").setInputFiles({ name: "a.png", mimeType: "image/png", buffer: first });
    const result = page.getByTestId("photo-result").first();
    await expect(result).toBeVisible({ timeout: 45_000 });
    // 押さなくても 2 枚目に進める（報告は任意）
    await page.getByTestId("after-file").setInputFiles({ name: "b.png", mimeType: "image/png", buffer: second });
    await expect(page.getByTestId("compare-result")).toBeVisible({ timeout: 45_000 });
    expect(await page.evaluate(() => localStorage.length)).toBe(0);
    await expect(page.getByTestId("misjudge-log")).toHaveCount(0);

    // 1 枚目の結果で知らせる（判定に応じたボタンが 1 つだけ出る）
    const button = result.getByTestId("misjudge-report");
    await expect(button).toHaveText(/タオルなのに通らなかった|タオルではないのに通った/);
    const label = await button.textContent();
    await button.click();
    await expect(result.getByTestId("misjudge-thanks")).toBeVisible();
    await expect(result.getByTestId("misjudge-report")).toHaveCount(0);
    await expect(page.getByTestId(label === "タオルなのに通らなかった" ? "misjudge-missed" : "misjudge-false-pass")).toHaveText("1 回");

    // 残したのは決まったキーの、決まった項目だけ（画像・特徴なし）
    const raw = await page.evaluate(() => ({ keys: Object.keys(localStorage), value: localStorage.getItem("ohuro_lab_misjudge_log") ?? "" }));
    expect(raw.keys).toEqual(["ohuro_lab_misjudge_log"]);
    expect(raw.value).not.toMatch(/data:|base64|image\//i);
    const log = JSON.parse(raw.value);
    expect(log).toHaveLength(1);
    expect(Object.keys(log[0]).sort()).toEqual(["at", "bathTowelScore", "kind", "model", "verdict"]);

    // 再読み込みしても件数が残る
    await page.reload();
    await expect(page.getByTestId("misjudge-log")).toBeVisible();

    // 通信は自分のオリジンからの読み込み（GET・本文なし）だけ
    for (const r of requests.slice(before)) {
      expect(new URL(r.url).origin, r.url).toBe(origin);
      expect(r.method, r.url).toBe("GET");
      expect(r.body, r.url).toBe(0);
    }

    // 「記録を消す」で消える
    await page.getByTestId("misjudge-clear").click();
    await expect(page.getByTestId("misjudge-log")).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.length)).toBe(0);
  });

  test("判定の間違いの報告（#87）: 保存できないときは知らせ、未報告のまま残す", async ({ page }) => {
    await page.goto("/lab/photo-check");
    const first = await drawPattern(page, 0);
    await page.getByTestId("before-file").setInputFiles({ name: "a.png", mimeType: "image/png", buffer: first });
    const result = page.getByTestId("photo-result").first();
    await expect(result).toBeVisible({ timeout: 45_000 });
    // 保存できる量の上限に達した状態を再現する
    await page.evaluate(() => {
      Storage.prototype.setItem = () => {
        throw new DOMException("full", "QuotaExceededError");
      };
    });
    await result.getByTestId("misjudge-report").click();
    await expect(page.getByRole("alert").filter({ hasText: "記録を残せませんでした" })).toBeVisible();
    await expect(result.getByTestId("misjudge-report")).toBeVisible();
    await expect(result.getByTestId("misjudge-thanks")).toHaveCount(0);
    await expect(page.getByTestId("misjudge-log")).toHaveCount(0);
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
