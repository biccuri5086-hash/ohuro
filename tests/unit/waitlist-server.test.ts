import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { CONFIRM_NOTICES } from "@/lib/waitlist/confirm-notice";
import { buildConfirmationEmail, createConsoleSender, createResendSender, maskEmail, redactUrlSecrets } from "@/server/waitlist/email";
import {
  checkSameOrigin,
  clientKeyFrom,
  isSameOrigin,
  originMismatchReason,
  readWaitlistEnv,
  WaitlistConfigError,
} from "@/server/waitlist";
import { generateToken, hashToken, isWellFormedToken, keyedHash } from "@/server/waitlist/tokens";

const sender = { operatorName: "テスト運営", contact: "contact@example.com" };
// ダミーのキー（秘密情報検査に引っかからないよう実行時に組み立てる）
const FAKE_KEY = ["re", "dummy", "value"].join("_");
const goodEnv = {
  WAITLIST_DATABASE_URL: "postgres://u:p@127.0.0.1:5432/db",
  APP_BASE_URL: "https://ohuro.example",
  RATE_LIMIT_SECRET: "x".repeat(32),
  EMAIL_PROVIDER: "console",
};

describe("tokens", () => {
  it("トークンは 43 文字の base64url で毎回異なる", () => {
    const a = generateToken();
    const b = generateToken();
    expect(isWellFormedToken(a)).toBe(true);
    expect(a).not.toBe(b);
  });
  it("ハッシュは 64 桁の16進数で、元のトークンを含まない", () => {
    const t = generateToken();
    const h = hashToken(t);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain(t);
  });
  it("形式が違うトークンは不正", () => {
    for (const t of ["", "abc", `${"a".repeat(42)}=`, "a".repeat(44), undefined, 1]) expect(isWellFormedToken(t)).toBe(false);
  });
  it("鍵付きハッシュは秘密値が違えば変わる", () => {
    expect(keyedHash("s1", "203.0.113.1")).not.toBe(keyedHash("s2", "203.0.113.1"));
    expect(keyedHash("s1", "203.0.113.1")).not.toContain("203.0.113.1");
  });
});

describe("確認メール", () => {
  it("確認リンク・開発中・送信者表示を含み、リンクを HTML エスケープする", () => {
    const m = buildConfirmationEmail('https://ohuro.example/confirm?token=abc&x="<>', "https://ohuro.example/unsubscribe?token=u", sender);
    expect(m.text).toContain("https://ohuro.example/confirm?token=abc");
    expect(m.text).toContain("開発中");
    expect(m.text).toContain("送信者: テスト運営");
    expect(m.html).toContain("&amp;x=&quot;&lt;&gt;");
    expect(m.html).not.toContain('"<>');
  });
  it("配信停止・削除リンクを本文に含む", () => {
    const m = buildConfirmationEmail("https://ohuro.example/confirm?token=c", "https://ohuro.example/unsubscribe?token=u", sender);
    expect(m.text).toContain("配信停止・登録データの削除");
    expect(m.text).toContain("https://ohuro.example/unsubscribe?token=u");
    expect(m.html).toContain("https://ohuro.example/unsubscribe?token=u");
  });
  it("開発用の送信はメールアドレスを伏せてログに出す", async () => {
    const log = vi.fn();
    await createConsoleSender(sender, log).sendConfirmation({ to: "secret.user@example.com", confirmUrl: "https://x/confirm", unsubscribeUrl: "https://x/u", oneClickUrl: "https://x/o" });
    expect(log.mock.calls[0]![0]).not.toContain("secret.user");
    expect(maskEmail("secret.user@example.com")).toBe("s***@example.com");
  });
  it("開発用の送信は確認トークンをログに出さない（Codex 指摘 PR #20）", async () => {
    const log = vi.fn();
    const token = "T".repeat(43);
    await createConsoleSender(sender, log).sendConfirmation({
      to: "a@example.com",
      confirmUrl: `https://ohuro.example/confirm?token=${token}`,
      unsubscribeUrl: `https://ohuro.example/unsubscribe?token=${token}`,
      oneClickUrl: `https://ohuro.example/api/waitlist/one-click?token=${token}`,
    });
    const line = String(log.mock.calls[0]![0]);
    expect(line).not.toContain(token);
    expect(line).toContain("/confirm?token=%5Bredacted%5D");
    expect(redactUrlSecrets("not a url ?token=abc")).toBe("[redacted-url]");
  });
  it("Resend 送信の失敗時、エラーにメールアドレスと API キーを含めない", async () => {
    const fetchImpl = vi.fn(async () => new Response("nope", { status: 422 }));
    const s = createResendSender({ apiKey: FAKE_KEY, from: "o@ohuro.example", sender, fetchImpl });
    const err = await s
      .sendConfirmation({ to: "victim@example.com", confirmUrl: "https://x", unsubscribeUrl: "https://x/u", oneClickUrl: "https://x/o?token=t" })
      .catch((e: Error) => e);
    expect(String(err)).not.toContain("victim@example.com");
    expect(String(err)).not.toContain(FAKE_KEY);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    const payload = JSON.parse(String(init.body));
    expect(payload.to).toEqual(["victim@example.com"]);
    // RFC 8058 ワンクリック配信停止のヘッダー
    expect(payload.headers["List-Unsubscribe"]).toBe("<https://x/o?token=t>");
    expect(payload.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });
});

describe("環境変数", () => {
  it("必要な値が揃えば読み込める", () => {
    expect(readWaitlistEnv(goodEnv).emailProvider).toBe("console");
  });
  it.each([
    ["WAITLIST_DATABASE_URL", undefined],
    ["APP_BASE_URL", undefined],
    ["RATE_LIMIT_SECRET", "short"],
    ["EMAIL_PROVIDER", "smtp"],
  ])("%s が不正なら起動しない", (key, value) => {
    expect(() => readWaitlistEnv({ ...goodEnv, [key]: value })).toThrow(WaitlistConfigError);
  });
  it.each(["production", "preview", "development"])("Vercel 上（%s）ではログ出力の仮送信を使えない", (vercelEnv) => {
    expect(() => readWaitlistEnv({ ...goodEnv, VERCEL_ENV: vercelEnv })).toThrow(/ローカル開発専用/);
  });
  it("outbox（E2E 用）は Vercel 上では使えず、出力先ファイルが必要", () => {
    expect(() => readWaitlistEnv({ ...goodEnv, EMAIL_PROVIDER: "outbox" })).toThrow(/E2E/);
    expect(() => readWaitlistEnv({ ...goodEnv, EMAIL_PROVIDER: "outbox", EMAIL_OUTBOX_FILE: "/tmp/x", VERCEL_ENV: "preview" })).toThrow(/E2E/);
    expect(readWaitlistEnv({ ...goodEnv, EMAIL_PROVIDER: "outbox", EMAIL_OUTBOX_FILE: "/tmp/x" }).emailProvider).toBe("outbox");
  });
  it("resend には API キーと送信元が必要", () => {
    expect(() => readWaitlistEnv({ ...goodEnv, EMAIL_PROVIDER: "resend" })).toThrow(/RESEND_API_KEY/);
  });
  it("運営者情報が未設定ならプレースホルダーを使う", () => {
    expect(readWaitlistEnv(goodEnv).sender.operatorName).toContain("公開前に記入");
  });
});

describe("リクエスト検査", () => {
  it("同一オリジンのみ許可", () => {
    expect(isSameOrigin("https://ohuro.example", "https://ohuro.example")).toBe(true);
    expect(isSameOrigin("https://evil.example", "https://ohuro.example")).toBe(false);
    expect(isSameOrigin(null, "https://ohuro.example")).toBe(false);
    expect(isSameOrigin("not a url", "https://ohuro.example")).toBe(false);
  });
  it("拒否の理由を返す（一致すれば null）", () => {
    const base = "https://ohuro-quest.com";
    expect(originMismatchReason("https://ohuro-quest.com", base)).toBeNull();
    expect(originMismatchReason("https://ohuro-quest.com", "https://ohuro-quest.com/")).toBeNull();
    expect(originMismatchReason(null, base)).toBe("Origin ヘッダーがありません");
    expect(originMismatchReason("null", base)).toBe("Origin が null です");
    expect(originMismatchReason("not a url", base)).toBe("Origin ヘッダーを URL として解釈できません");
    expect(originMismatchReason("https://ohuro-quest.com", "not a url")).toBe("APP_BASE_URL を URL として解釈できません");
    expect(originMismatchReason("https://www.ohuro-quest.com", base)).toBe(
      "Origin https://www.ohuro-quest.com が APP_BASE_URL の https://ohuro-quest.com と一致しません",
    );
    expect(originMismatchReason("http://ohuro-quest.com", base)).toContain("一致しません");
  });
  it("理由には origin 部分だけを出し、パスやクエリは出さない", () => {
    const reason = originMismatchReason("https://evil.example/path?token=secret-value", "https://ohuro-quest.com/x?y=1");
    expect(reason).toBe("Origin https://evil.example が APP_BASE_URL の https://ohuro-quest.com と一致しません");
    expect(reason).not.toContain("secret-value");
    expect(reason).not.toContain("?");
  });
  it("拒否したときだけログに 1 行残し、判定は isSameOrigin と同じ", () => {
    const cases: [string | null, string][] = [
      ["https://ohuro.example", "https://ohuro.example"],
      ["https://evil.example", "https://ohuro.example"],
      [null, "https://ohuro.example"],
      ["not a url", "https://ohuro.example"],
    ];
    for (const [origin, base] of cases) {
      const logs: string[] = [];
      const ok = checkSameOrigin("POST /api/waitlist", origin, base, (m) => logs.push(m));
      expect(ok).toBe(isSameOrigin(origin, base));
      expect(logs.length).toBe(ok ? 0 : 1);
      if (!ok) expect(logs[0]).toMatch(/^\[waitlist\] POST \/api\/waitlist を拒否しました（同一オリジン検査）: /);
    }
  });
  it("x-forwarded-for の先頭を送信元とする", () => {
    expect(clientKeyFrom(new Headers({ "x-forwarded-for": "203.0.113.5, 10.0.0.1" }))).toBe("203.0.113.5");
    expect(clientKeyFrom(new Headers())).toBe("unknown");
  });
});

describe("公開時期の表記（D-191-1 の「2027年春ごろ予定」に合わせる。#251）", () => {
  const when = "公開は2027年春ごろの予定です（変わる場合があります）。";

  it("確認メール（テキスト版・HTML版）", () => {
    const m = buildConfirmationEmail("https://ohuro.example/confirm?token=c", "https://ohuro.example/unsubscribe?token=u", { operatorName: "運営", contact: "a@example.com" });
    for (const body of [m.text, m.html]) {
      expect(body).toContain(when);
      expect(body).not.toContain("公開日は未定");
    }
  });

  it("登録完了の画面", () => {
    // 文面は確認ページと結果ページで共通の定義にある（Issue #283）
    expect(CONFIRM_NOTICES.confirmed.body.join("")).toContain(when);
    for (const file of ["../../src/lib/waitlist/confirm-notice.ts", "../../src/app/confirm/result/page.tsx", "../../src/app/confirm/page.tsx"]) {
      expect(readFileSync(new URL(file, import.meta.url), "utf8")).not.toContain("公開日は未定");
    }
  });
});
