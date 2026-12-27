import { renderToStaticMarkup } from "react-dom/server";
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
import ConfirmResultPage from "@/app/confirm/result/page";
import { CONFIRM_NOTICES } from "@/lib/waitlist/confirm-notice";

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

  it("有効なリンク・使えないリンクの状態・形が正しくないリンクを分けて数える", async () => {
    const statuses = ["already_confirmed", "superseded", "unsubscribed", "expired", "not_found"];
    lookupConfirmation.mockResolvedValueOnce({ status: "usable", marketingOptIn: false });
    for (const status of statuses) lookupConfirmation.mockResolvedValueOnce({ status });
    for (let i = 0; i <= statuses.length; i++) await render(TOKEN);
    await render("short");
    await render(undefined);
    expect(metrics().map((m) => m.reason)).toEqual([
      "token_usable",
      ...statuses.map((s) => `token_${s}`),
      "token_malformed",
      "token_malformed",
    ]);
    expect(metrics().every((m) => m.metric === "confirm_page_view")).toBe(true);
  });

  it("確認ページを開くだけでは確認は実行されない（GET では状態を変えない）", async () => {
    lookupConfirmation.mockResolvedValue({ status: "usable", marketingOptIn: true });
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

describe("確認ページの案内: 使えるリンクのときだけ確認ボタンを出す（Issue #283）", () => {
  const html = async (token?: string | string[]) => renderToStaticMarkup(await ConfirmPage({ searchParams: Promise.resolve({ token }) }));
  const BUTTON = "登録を確認する";
  const SIGNUP = 'href="/#signup"';

  it("使えるリンクでは、確認ボタンと登録時の宣伝メールの希望を出す", async () => {
    lookupConfirmation.mockResolvedValue({ status: "usable", marketingOptIn: true });
    const out = await html(TOKEN);
    expect(out).toContain(BUTTON);
    expect(out).toContain("checked");
    expect(out).not.toContain(SIGNUP);
  });

  it.each([
    ["already_confirmed", "この登録は確認済みです", false],
    ["superseded", "このリンクは古くなっています", true],
    ["unsubscribed", "メールの配信を停止しています", true],
    ["expired", "確認リンクの有効期限が切れています", true],
    ["not_found", "確認できませんでした", true],
  ] as const)("%s では確認ボタンを出さず、案内を出す。トークンを画面に出さない", async (status, title, signup) => {
    lookupConfirmation.mockResolvedValue({ status });
    const out = await html(TOKEN);
    expect(out).toContain(`<h1>${title}</h1>`);
    expect(out).not.toContain(BUTTON);
    expect(out).not.toContain("<form");
    expect(out).not.toContain(TOKEN);
    expect(out.includes(SIGNUP)).toBe(signup);
  });

  it("配信停止中の人には、登録が完了しているとも、新しいメールを開くようにとも言わない", async () => {
    lookupConfirmation.mockResolvedValue({ status: "unsubscribed" });
    const out = await html(TOKEN);
    expect(out).not.toContain("完了しています");
    expect(out).not.toContain("いちばん新しい");
  });

  it("形が違う・ない・重複したトークンでは、データベースを読まずに案内を出す", async () => {
    for (const token of ["short", undefined, [TOKEN, TOKEN]]) {
      const out = await html(token);
      expect(out).toContain("確認できませんでした");
      expect(out).not.toContain(BUTTON);
      expect(out).toContain(SIGNUP);
    }
    expect(lookupConfirmation).not.toHaveBeenCalled();
  });

  it("状態を読めなかったときは、確認ボタンを出す（宣伝メールは選ばれていない状態）", async () => {
    lookupConfirmation.mockRejectedValueOnce(new Error("db"));
    const out = await html(TOKEN);
    expect(out).toContain(BUTTON);
    expect(out).not.toContain("checked");
  });
});

describe("確認の結果: 転送先と結果ページの案内（Issue #283）", () => {
  const html = async (status?: string | string[], survey?: string) =>
    renderToStaticMarkup(await ConfirmResultPage({ searchParams: Promise.resolve({ status, survey }) }));

  it.each(["already_confirmed", "superseded", "unsubscribed", "expired", "invalid"] as const)("%s を結果ページへ渡し、同じ状態の案内を出す", async (status) => {
    confirm.mockResolvedValueOnce({ status });
    const form = new FormData();
    form.set("token", TOKEN);
    const res = await confirmPost(new Request("https://example.test/api/waitlist/confirm", { method: "POST", body: form }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`https://example.test/confirm/result?status=${status}`);
    const out = await html(status);
    expect(out).toContain(`<h1>${CONFIRM_NOTICES[status].title}</h1>`);
    expect(out.includes('href="/#signup"')).toBe(status !== "already_confirmed");
  });

  it("完了したときだけアンケートを案内し、登録フォームへの入口は出さない", async () => {
    const out = await html("confirmed", TOKEN);
    expect(out).toContain("事前登録が完了しました");
    expect(out).toContain("アンケートに答える");
    expect(out).not.toContain('href="/#signup"');
    expect(await html("superseded", TOKEN)).not.toContain("アンケートに答える");
  });

  it("一覧にない status は、確認できなかったときの案内にする", async () => {
    for (const status of [undefined, "", "unknown", "__proto__", "constructor", "toString", "hasOwnProperty", "<b>x</b>", ["confirmed", "confirmed"]]) {
      const out = await html(status, TOKEN);
      expect(out).toContain("<h1>確認できませんでした</h1>");
      expect(out).not.toContain("アンケートに答える");
      expect(out).not.toContain("<b>");
    }
  });

  it("再送が必ず届くとは書かない（間隔と 1 日の上限がある）", () => {
    for (const key of ["superseded", "unsubscribed", "expired", "invalid"] as const) {
      expect(CONFIRM_NOTICES[key].body.join("")).toContain("送られないことがあります");
    }
  });
});
