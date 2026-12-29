import { beforeEach, describe, expect, it, vi } from "vitest";

// アンケート保存 API が、画面にある全質問（衣装の価格を含む）を保存処理へ渡すことを確かめる。
const submitSurvey = vi.fn(async () => ({ status: "saved" }));

vi.mock("@/server/waitlist", () => ({
  getWaitlist: () => ({ env: { baseUrl: "https://example.test" }, service: { submitSurvey } }),
  checkSameOrigin: () => true,
}));

import { POST } from "@/app/api/waitlist/survey/route";
import { SURVEY_QUESTIONS } from "@/lib/waitlist/survey";

describe("POST /api/waitlist/survey", () => {
  beforeEach(() => submitSurvey.mockClear());

  it("衣装の価格の回答を保存処理へ渡す", async () => {
    const form = new FormData();
    form.set("token", "t");
    form.set("costume_price", "up_to_600");
    await POST(new Request("https://example.test/api/waitlist/survey", { method: "POST", body: form }));
    expect(submitSurvey).toHaveBeenCalledTimes(1);
    const [, raw] = submitSurvey.mock.calls[0] as unknown as [unknown, Record<string, unknown>];
    expect(raw.costume_price).toBe("up_to_600");
  });

  it("画面にある単一選択の質問は、すべて保存処理へ渡す", async () => {
    const form = new FormData();
    form.set("token", "t");
    const single = Object.entries(SURVEY_QUESTIONS).filter(([, q]) => (q as { type?: string }).type !== "multiple");
    for (const [key] of single) form.set(key, "x");
    await POST(new Request("https://example.test/api/waitlist/survey", { method: "POST", body: form }));
    const [, raw] = submitSurvey.mock.calls[0] as unknown as [unknown, Record<string, unknown>];
    for (const [key] of single) expect(raw, `質問 ${key}`).toHaveProperty(key, "x");
  });
});
