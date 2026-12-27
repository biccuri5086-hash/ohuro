import { describe, expect, it } from "vitest";
import {
  CONFIRM_PAGE_REASONS,
  CONFIRM_REASONS,
  logWaitlistMetric,
  METRIC_LOG_PREFIX,
  REGISTER_REASONS,
  type WaitlistMetric,
} from "@/server/waitlist/metrics";

function capture(entry: WaitlistMetric): string[] {
  const lines: string[] = [];
  logWaitlistMetric(entry, (l) => lines.push(l));
  return lines;
}

describe("理由別の件数の記録（Issue #272）", () => {
  it("接頭辞つきの JSON 1 行で、決めたキーだけを書く", () => {
    const [line] = capture({ metric: "register_result", reason: "bot_honeypot", source: "form" });
    expect(line).toBe(`${METRIC_LOG_PREFIX} {"metric":"register_result","reason":"bot_honeypot","source":"form"}`);
    expect(JSON.parse(line!.slice(METRIC_LOG_PREFIX.length + 1))).toEqual({ metric: "register_result", reason: "bot_honeypot", source: "form" });
  });

  it("source は登録の件数にだけ付く。確認・確認ページの記録には付けない", () => {
    // 型の外から余計な値が渡されても、決めたキー以外は書かない
    const dirty = { metric: "confirm_result", reason: "expired", source: "x", email: "user@example.com", token: "t".repeat(43), ip: "203.0.113.9" } as unknown as WaitlistMetric;
    const [line] = capture(dirty);
    expect(JSON.parse(line!.slice(METRIC_LOG_PREFIX.length + 1))).toEqual({ metric: "confirm_result", reason: "expired" });
    expect(line).not.toMatch(/example\.com|203\.0\.113|ttttt/);
  });

  it("どの理由の行にも、メールアドレス・トークン・IP らしい値は含まれない", () => {
    const entries: WaitlistMetric[] = [
      ...REGISTER_REASONS.flatMap((reason) => [
        { metric: "register_result", reason } as const,
        { metric: "register_result", reason, source: "resend_button" } as const,
      ]),
      ...CONFIRM_REASONS.map((reason) => ({ metric: "confirm_result", reason }) as const),
      ...CONFIRM_PAGE_REASONS.map((reason) => ({ metric: "confirm_page_view", reason }) as const),
    ];
    for (const entry of entries) {
      const [line] = capture(entry);
      const body = line!.slice(METRIC_LOG_PREFIX.length + 1);
      expect(body).not.toMatch(/@/);
      expect(body).not.toMatch(/[A-Za-z0-9_-]{40,}/);
      expect(body).not.toMatch(/\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/);
      expect(body).toMatch(/^\{"metric":"[a-z_]+","reason":"[a-z_]+"(,"source":"[a-z_]+")?\}$/);
    }
  });

  it("記録の失敗（出力先の例外）は外へ出さない", () => {
    expect(() =>
      logWaitlistMetric({ metric: "confirm_result", reason: "confirmed" }, () => {
        throw new Error("log down");
      }),
    ).not.toThrow();
  });
});
