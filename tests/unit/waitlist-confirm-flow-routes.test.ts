import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 登録 API・確認 API・確認ページが、理由別の件数をログに残し、個人情報を含めないことを確かめる（Issue #272 A-2・A-3）。
const register = vi.fn();
const confirm = vi.fn();
const lookupConfirmation = vi.fn();
let originOk = true;
let emailFrom: string | undefined = "おふろクエスト <noreply@mail.example.test>";
let initError: Error | null = null;

vi.mock("@/server/waitlist", () => ({
  WaitlistConfigError: class WaitlistConfigError extends Error {},
  getWaitlist: () => {
    if (initError) throw initError;
    return { env: { baseUrl: "https://example.test", emailFrom }, service: { register, confirm, lookupConfirmation } };
  },
  checkSameOrigin: () => originOk,
  clientKeyFrom: () => "203.0.113.9",
}));

import { POST as registerPost } from "@/app/api/waitlist/route";
import { POST as confirmPost } from "@/app/api/waitlist/confirm/route";
import ConfirmPage from "@/app/confirm/page";

const TOKEN = "A".repeat(43);
const EMAIL = "someone@example.org";

let info: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;
const metrics = (): Record<string, string>[] =>
  (info.mock.calls as unknown[][])
    .map((c) => String(c[0]))
    .filter((l) => l.startsWith("[waitlist:metric] "))
    .map((l) => JSON.parse(l.slice("[waitlist:metric] ".length)) as Record<string, string>);

beforeEach(() => {
  register.mockReset();
  confirm.mockReset();
  lookupConfirmation.mockReset();
  originOk = true;
  emailFrom = "おふろクエスト <noreply@mail.example.test>";
  initError = null;
  info = vi.spyOn(console, "info").mockImplementation(() => {});
  error = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  info.mockRestore();
  error.mockRestore();
});

function registerRequest(body: unknown, headers: Record<string, string> = { "content-type": "application/json" }) {
  return new Request("https://example.test/api/waitlist", {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("POST /api/waitlist の入口での拒否", () => {
  it("Origin 不一致・Content-Type 違い・大きすぎる本文・壊れた JSON を理由別に数える", async () => {
    originOk = false;
    expect((await registerPost(registerRequest({ email: EMAIL }))).status).toBe(403);
    originOk = true;
    expect((await registerPost(registerRequest({ email: EMAIL }, { "content-type": "text/plain" }))).status).toBe(415);
    expect((await registerPost(registerRequest("x".repeat(5000)))).status).toBe(413);
    expect((await registerPost(registerRequest("{not json"))).status).toBe(400);
    expect(metrics()).toEqual([
      { metric: "register_result", reason: "forbidden_origin" },
      { metric: "register_result", reason: "unsupported_media_type" },
      { metric: "register_result", reason: "payload_too_large" },
      { metric: "register_result", reason: "bad_request" },
    ]);
    expect(register).not.toHaveBeenCalled();
  });

  it("設定不備（503）と登録処理の例外（500）を数える", async () => {
    initError = new Error("init");
    expect((await registerPost(registerRequest({ email: EMAIL }))).status).toBe(503);
    initError = null;
    register.mockRejectedValueOnce(new Error(`db failed for ${EMAIL}`));
    expect((await registerPost(registerRequest({ email: EMAIL }))).status).toBe(500);
    expect(metrics()).toEqual([
      { metric: "register_result", reason: "unavailable" },
      { metric: "register_result", reason: "server_error" },
    ]);
  });

  it("記録の行にも、エラーログにも、メールアドレス・IP を出さない", async () => {
    register.mockRejectedValueOnce(new Error(`db failed for ${EMAIL}`));
    await registerPost(registerRequest({ email: EMAIL }));
    const all = [...info.mock.calls, ...error.mock.calls].map((c: unknown[]) => String(c[0])).join("\n");
    expect(all).not.toContain(EMAIL);
    expect(all).not.toContain("203.0.113.9");
  });
});

describe("POST /api/waitlist の受付と再送", () => {
  it("受け付けたとき、送信元（確認メールの From）を返す。判定の内訳は応答に出さない", async () => {
    register.mockResolvedValue({ status: "accepted" });
    const res = await registerPost(registerRequest({ email: EMAIL, consent: true, elapsedMs: 5000 }));
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ ok: true, sender: { name: "おふろクエスト", address: "noreply@mail.example.test" } });
  });

  it("送信元が未設定（ローカル開発など）なら sender は null", async () => {
    emailFrom = undefined;
    register.mockResolvedValue({ status: "accepted" });
    const res = await registerPost(registerRequest({ email: EMAIL, consent: true, elapsedMs: 5000 }));
    expect(await res.json()).toEqual({ ok: true, sender: null });
  });

  it("再送ボタンの印（resend）を登録処理へ渡す。既存の入力検査・上限は登録処理のまま", async () => {
    register.mockResolvedValue({ status: "accepted" });
    await registerPost(registerRequest({ email: EMAIL, consent: true, elapsedMs: 65000, resend: true }));
    expect(register).toHaveBeenCalledWith(expect.objectContaining({ resend: true, clientKey: "203.0.113.9" }));
  });

  it("上限（429）はそのまま返す", async () => {
    register.mockResolvedValue({ status: "rate_limited" });
    const res = await registerPost(registerRequest({ email: EMAIL, consent: true, elapsedMs: 65000, resend: true }));
    expect(res.status).toBe(429);
  });
});

describe("POST /api/waitlist/confirm の失敗の記録", () => {
  function confirmRequest() {
    const form = new FormData();
    form.set("token", TOKEN);
    return new Request("https://example.test/api/waitlist/confirm", { method: "POST", body: form });
  }

  it("Origin 不一致を数え、確認は実行しない", async () => {
    originOk = false;
    const res = await confirmPost(confirmRequest());
    expect(res.headers.get("location")).toContain("status=invalid");
    expect(metrics()).toEqual([{ metric: "confirm_result", reason: "forbidden_origin" }]);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("確認処理の例外を数える。トークンはログに出さない", async () => {
    confirm.mockRejectedValueOnce(new Error(`failed ${TOKEN}`));
    const res = await confirmPost(confirmRequest());
    expect(res.headers.get("location")).toContain("status=error");
    expect(metrics()).toEqual([{ metric: "confirm_result", reason: "error" }]);
    const all = [...info.mock.calls, ...error.mock.calls].map((c: unknown[]) => String(c[0])).join("\n");
    expect(all).not.toContain(TOKEN);
  });
});

describe("確認ページ（GET /confirm）の表示の記録", () => {
  const render = (token?: string) => ConfirmPage({ searchParams: Promise.resolve({ token }) });

  it("有効なリンク・無効なリンク・形が正しくないリンクを分けて数える", async () => {
    lookupConfirmation.mockResolvedValueOnce({ marketingOptIn: false }).mockResolvedValueOnce(null);
    await render(TOKEN);
    await render(TOKEN);
    await render("short");
    await render(undefined);
    expect(metrics().map((m) => m.reason)).toEqual(["token_usable", "token_unusable", "token_malformed", "token_malformed"]);
    expect(metrics().every((m) => m.metric === "confirm_page_view")).toBe(true);
  });

  it("確認ページを開くだけでは確認は実行されない（GET では状態を変えない）", async () => {
    lookupConfirmation.mockResolvedValue({ marketingOptIn: true });
    await render(TOKEN);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("表示用の参照が失敗しても、ページは表示でき、失敗を数える。トークンは記録しない", async () => {
    lookupConfirmation.mockRejectedValueOnce(new Error("db"));
    await expect(render(TOKEN)).resolves.toBeTruthy();
    expect(metrics()).toEqual([{ metric: "confirm_page_view", reason: "lookup_error" }]);
    const all = info.mock.calls.map((c: unknown[]) => String(c[0])).join("\n");
    expect(all).not.toContain(TOKEN);
  });
});
