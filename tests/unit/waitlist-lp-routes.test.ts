import { beforeEach, describe, expect, it, vi } from "vitest";

// 登録・イベントの API が、LP の種類と UTM（配信面を含む）を保存処理へ渡すことを確かめる（Issue #282）。値の検査は service 側で行う
const register = vi.fn<(input: Record<string, unknown>) => Promise<{ status: string }>>(async () => ({ status: "accepted" }));
const recordEvent = vi.fn<(input: Record<string, unknown>) => Promise<{ status: string }>>(async () => ({ status: "recorded" }));

vi.mock("@/server/waitlist", () => ({
  getWaitlist: () => ({ env: { baseUrl: "https://example.test" }, service: { register, recordEvent } }),
  checkSameOrigin: () => true,
  clientKeyFrom: () => "192.0.2.1",
  WaitlistConfigError: class extends Error {},
}));

import { POST as postEvent } from "@/app/api/events/route";
import { POST as postSignup } from "@/app/api/waitlist/route";

const utm = { utm_source: "ig", utm_content: "ad_a_v1", utm_term: "instagram_stories" };
const post = (path: string, body: unknown) =>
  new Request(`https://example.test${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("LP の種類と配信面の受け渡し", () => {
  beforeEach(() => {
    register.mockClear();
    recordEvent.mockClear();
  });

  it("POST /api/events", async () => {
    const res = await postEvent(post("/api/events", { name: "lp_view", sessionId: "session-0001", utm, lp: "yado" }));
    expect(res.status).toBe(204);
    expect(recordEvent.mock.calls[0]![0]).toMatchObject({ utm, lp: "yado" });
  });

  it("POST /api/waitlist", async () => {
    const res = await postSignup(post("/api/waitlist", { email: "a@ohuro-mail.jp", consent: true, elapsedMs: 5000, utm, lp: "yado2" }));
    expect(res.status).toBe(202);
    expect(register.mock.calls[0]![0]).toMatchObject({ utm, lp: "yado2" });
  });

  it("lp を送らない古いページからの送信も受け付ける", async () => {
    expect((await postEvent(post("/api/events", { name: "lp_view", sessionId: "session-0001", utm }))).status).toBe(204);
    expect((await postSignup(post("/api/waitlist", { email: "a@ohuro-mail.jp", consent: true, elapsedMs: 5000, utm }))).status).toBe(202);
  });
});
