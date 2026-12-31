import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createWaitlistService, type RegisterInput } from "@/server/waitlist/service";
import { CONSENT_VERSION } from "@/lib/waitlist/consent";
import type { EmailSender } from "@/server/waitlist/email";
import type { WaitlistMetric } from "@/server/waitlist/metrics";
import { createTestDatabase, type Sql } from "./helpers";

let sql: Sql;
let drop: () => Promise<void>;
let clock: Date;
let sent: { to: string; confirmUrl: string; unsubscribeUrl: string; oneClickUrl: string }[];
let failSend = false;
const errors: string[] = [];
const metrics: WaitlistMetric[] = [];

const sender: EmailSender = {
  async sendConfirmation(m) {
    if (failSend) throw new Error("provider down");
    sent.push(m);
  },
};

function service() {
  return createWaitlistService({
    sql,
    sender,
    baseUrl: "https://ohuro.example",
    rateLimitSecret: "s".repeat(32),
    now: () => new Date(clock),
    logError: (m) => errors.push(m),
    logMetric: (m) => metrics.push(m),
  });
}

const advance = (ms: number) => {
  clock = new Date(clock.getTime() + ms);
};
const tokenOf = (url: string) => new URL(url).searchParams.get("token")!;
let ipSeq = 0;
const input = (over: Partial<RegisterInput> = {}): RegisterInput => ({
  email: "user@ohuro-mail.jp",
  consent: true,
  elapsedMs: 5000,
  clientKey: `198.51.100.${ipSeq++ % 250}`,
  ...over,
});
const countSignups = async () => (await sql`select count(*)::int as n from waitlist.signups`)[0]!.n as number;

beforeAll(async () => {
  ({ sql, drop } = await createTestDatabase());
});
afterAll(async () => {
  await drop?.();
});
beforeEach(async () => {
  await sql`truncate waitlist.signups, waitlist.tokens, waitlist.events, waitlist.rate_limits restart identity cascade`;
  clock = new Date("2026-11-20T10:00:00Z");
  sent = [];
  failSend = false;
  errors.length = 0;
  metrics.length = 0;
});

describe("登録（G0-2）", () => {
  it("新規登録で未確認の登録・確認トークン・確認メール1通・登録イベントができる", async () => {
    const r = await service().register(input({ utm: { utm_source: "instagram", utm_content: "ad_a_v1", bad: "x" } }));
    expect(r.status).toBe("accepted");
    const [s] = await sql`select * from waitlist.signups`;
    expect(s!.email_normalized).toBe("user@ohuro-mail.jp");
    expect(s!.confirmed_at).toBeNull();
    expect(s!.utm_content).toBe("ad_a_v1");
    expect(s!.consent_version).toBe(CONSENT_VERSION); // 登録時の同意文面の版を記録
    expect(s!.is_test).toBe(false);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.confirmUrl).toMatch(/^https:\/\/ohuro\.example\/confirm\?token=[A-Za-z0-9_-]{43}$/);
    const tokens = await sql`select token_hash, purpose from waitlist.tokens order by purpose`;
    // 確認用と配信停止用（G0-3）が1件ずつ
    expect(tokens.map((t) => t.purpose)).toEqual(["confirm", "unsubscribe"]);
    for (const t of tokens) {
      expect(t.token_hash).not.toContain(tokenOf(sent[0]!.confirmUrl)); // 平文は保存しない
      expect(t.token_hash).not.toContain(tokenOf(sent[0]!.unsubscribeUrl));
    }
    const ev = await sql`select name, utm_content from waitlist.events`;
    expect(ev.map((e) => [e.name, e.utm_content])).toEqual([["signup_created", "ad_a_v1"]]);
  });

  it("不正なメールアドレスは保存せずエラーにする", async () => {
    expect((await service().register(input({ email: "not-an-email" }))).status).toBe("invalid_email");
    expect(await countSignups()).toBe(0);
    expect(sent).toHaveLength(0);
  });

  it("同意がなければ保存しない", async () => {
    expect((await service().register(input({ consent: "true" }))).status).toBe("consent_required");
    expect(await countSignups()).toBe(0);
  });

  it("ハニーポットに入力がある・送信が速すぎる場合は保存も送信もしないが、応答は同じ", async () => {
    expect((await service().register(input({ honeypot: "http://spam" }))).status).toBe("accepted");
    expect((await service().register(input({ elapsedMs: 300 }))).status).toBe("accepted");
    expect(await countSignups()).toBe(0);
    expect(sent).toHaveLength(0);
  });

  it("二重送信・表記ゆれの再登録は1件として扱う", async () => {
    const svc = service();
    await Promise.all([svc.register(input()), svc.register(input({ email: " USER@Ohuro-Mail.jp " }))]);
    expect(await countSignups()).toBe(1);
    const created = await sql`select count(*)::int as n from waitlist.events where name = 'signup_created'`;
    expect(created[0]!.n).toBe(1);
  });

  it("確認メールの再送は 60 秒間隔・24 時間に 3 通まで。最新のリンクだけ有効", async () => {
    const svc = service();
    await svc.register(input());
    await svc.register(input()); // 60 秒以内: 送らない
    expect(sent).toHaveLength(1);
    advance(61_000);
    await svc.register(input());
    advance(61_000);
    await svc.register(input());
    advance(61_000);
    await svc.register(input()); // 4 通目: 送らない
    expect(sent).toHaveLength(3);
    expect((await svc.confirm(tokenOf(sent[0]!.confirmUrl))).status).toBe("superseded"); // 古いリンク
    expect((await svc.confirm(tokenOf(sent[2]!.confirmUrl))).status).toBe("confirmed");
    advance(25 * 60 * 60 * 1000);
    await svc.register(input()); // 確認済み: 送らない
    expect(sent).toHaveLength(3);
  });

  it("24 時間たてば再送の上限はリセットされる", async () => {
    const svc = service();
    for (let i = 0; i < 3; i++) {
      await svc.register(input());
      advance(61_000);
    }
    await svc.register(input());
    expect(sent).toHaveLength(3);
    advance(24 * 60 * 60 * 1000);
    await svc.register(input());
    expect(sent).toHaveLength(4);
  });

  it("同じ送信元からの大量登録はレート制限する", async () => {
    const svc = service();
    const results = [];
    for (let i = 0; i < 12; i++) {
      results.push((await svc.register(input({ email: `bulk${i}@ohuro-mail.jp`, clientKey: "203.0.113.9" }))).status);
    }
    expect(results.filter((r) => r === "rate_limited")).toHaveLength(2);
    expect(await countSignups()).toBe(10);
    const keys = await sql`select key from waitlist.rate_limits`;
    expect(keys.every((k) => !String(k.key).includes("203.0.113.9"))).toBe(true); // IP を平文で保存しない
  });

  it("テスト用アドレスはテスト登録として保存する", async () => {
    await service().register(input({ email: "me+ohuro-test@gmail.com" }));
    const [s] = await sql`select is_test from waitlist.signups`;
    expect(s!.is_test).toBe(true);
    const [e] = await sql`select is_test from waitlist.events`;
    expect(e!.is_test).toBe(true);
  });

  it("宣伝メールの同意は任意で、同意日時と一緒に保存する", async () => {
    await service().register(input({ email: "a@ohuro-mail.jp" }));
    await service().register(input({ email: "b@ohuro-mail.jp", marketingOptIn: true }));
    const rows = await sql`select email_normalized, marketing_opt_in, marketing_opt_in_at from waitlist.signups order by email_normalized`;
    expect(rows.map((r) => [r.marketing_opt_in, r.marketing_opt_in_at !== null])).toEqual([
      [false, false],
      [true, true],
    ]);
  });

  it("メール送信に失敗しても登録は残り、ログにメールアドレスを出さない", async () => {
    failSend = true;
    expect((await service().register(input())).status).toBe("accepted");
    expect(await countSignups()).toBe(1);
    expect(errors.join()).not.toContain("user@ohuro-mail.jp");
  });
});

describe("確認（G0-2）", () => {
  it("確認すると確認済みになり、確認イベントが流入元付きで記録される", async () => {
    const svc = service();
    await svc.register(input({ utm: { utm_content: "ad_b_v1" } }));
    expect((await svc.confirm(tokenOf(sent[0]!.confirmUrl))).status).toBe("confirmed");
    const [s] = await sql`select confirmed_at from waitlist.signups`;
    expect(s!.confirmed_at).not.toBeNull();
    const [e] = await sql`select utm_content from waitlist.events where name = 'signup_confirmed'`;
    expect(e!.utm_content).toBe("ad_b_v1");
  });

  it("同じリンクの再利用は確認済みと表示し、確認イベントを重複させない", async () => {
    const svc = service();
    await svc.register(input());
    const t = tokenOf(sent[0]!.confirmUrl);
    await svc.confirm(t);
    expect((await svc.confirm(t)).status).toBe("already_confirmed");
    const n = await sql`select count(*)::int as n from waitlist.events where name = 'signup_confirmed'`;
    expect(n[0]!.n).toBe(1);
  });

  it("24 時間を過ぎたリンクは期限切れ", async () => {
    const svc = service();
    await svc.register(input());
    advance(24 * 60 * 60 * 1000 + 1);
    expect((await svc.confirm(tokenOf(sent[0]!.confirmUrl))).status).toBe("expired");
    const [s] = await sql`select confirmed_at from waitlist.signups`;
    expect(s!.confirmed_at).toBeNull();
  });

  it("改ざん・形式不正のトークンは不正", async () => {
    const svc = service();
    await svc.register(input());
    const t = tokenOf(sent[0]!.confirmUrl);
    const tampered = (t[0] === "A" ? "B" : "A") + t.slice(1);
    expect((await svc.confirm(tampered)).status).toBe("invalid");
    expect((await svc.confirm("short")).status).toBe("invalid");
    expect((await svc.confirm(undefined)).status).toBe("invalid");
  });

  it("宣伝メールの同意は確認ページで受信者が選んだ値だけを記録する（Codex 指摘 PR #20）", async () => {
    const svc = service();
    // 第三者が他人のアドレスを宣伝メール同意つきで送信
    await svc.register(input({ marketingOptIn: true }));
    const t = tokenOf(sent[0]!.confirmUrl);
    expect(await svc.lookupConfirmation(t)).toEqual({ status: "usable", marketingOptIn: true }); // 初期表示には使う
    // 受信者が確認ページでチェックを外して確認
    expect((await svc.confirm(t, { marketingOptIn: false })).status).toBe("confirmed");
    const [s] = await sql`select marketing_opt_in, marketing_opt_in_at from waitlist.signups`;
    expect([s!.marketing_opt_in, s!.marketing_opt_in_at]).toEqual([false, null]);
  });

  it("確認ページで受信者が選べば、確認時刻を同意日時として記録する", async () => {
    const svc = service();
    await svc.register(input());
    advance(5_000);
    await svc.confirm(tokenOf(sent[0]!.confirmUrl), { marketingOptIn: true });
    const [s] = await sql`select marketing_opt_in, marketing_opt_in_at, confirmed_at from waitlist.signups`;
    expect(s!.marketing_opt_in).toBe(true);
    expect(s!.marketing_opt_in_at).toEqual(s!.confirmed_at);
  });

  it("選択を渡さない確認は宣伝メールに同意しない扱い", async () => {
    const svc = service();
    await svc.register(input({ marketingOptIn: true }));
    await svc.confirm(tokenOf(sent[0]!.confirmUrl));
    const [s] = await sql`select marketing_opt_in from waitlist.signups`;
    expect(s!.marketing_opt_in).toBe(false);
  });

  it("未確認の再送では、確認ページの初期表示に最新の送信内容を使う", async () => {
    const svc = service();
    await svc.register(input({ marketingOptIn: true }));
    advance(61_000);
    await svc.register(input({ marketingOptIn: false }));
    expect(sent).toHaveLength(2);
    expect(await svc.lookupConfirmation(tokenOf(sent[1]!.confirmUrl))).toEqual({ status: "usable", marketingOptIn: false });
    expect(await svc.lookupConfirmation(tokenOf(sent[0]!.confirmUrl))).toEqual({ status: "superseded" }); // 古いリンクは無効
  });

  it("確認ページの読み取りは状態を変えず、無効・期限切れ・使用済みを分けて返す", async () => {
    const svc = service();
    await svc.register(input());
    const t = tokenOf(sent[0]!.confirmUrl);
    expect(await svc.lookupConfirmation(t)).toEqual({ status: "usable", marketingOptIn: false });
    const [s] = await sql`select confirmed_at from waitlist.signups`;
    expect(s!.confirmed_at).toBeNull();
    expect(await svc.lookupConfirmation("short")).toEqual({ status: "not_found" });
    await svc.confirm(t);
    expect(await svc.lookupConfirmation(t)).toEqual({ status: "already_confirmed" });
    await svc.register(input({ email: "late@ohuro-mail.jp" }));
    advance(24 * 60 * 60 * 1000 + 1);
    expect(await svc.lookupConfirmation(tokenOf(sent[1]!.confirmUrl))).toEqual({ status: "expired" });
  });

  it("解除済みの人が再登録すると、改めて確認からやり直す", async () => {
    const svc = service();
    await svc.register(input());
    await svc.confirm(tokenOf(sent[0]!.confirmUrl));
    await sql`update waitlist.signups set unsubscribed_at = now()`;
    advance(61_000);
    await svc.register(input());
    const [s] = await sql`select confirmed_at, unsubscribed_at from waitlist.signups`;
    expect(s!.confirmed_at).toBeNull();
    expect(s!.unsubscribed_at).toBeNull();
    expect(sent).toHaveLength(2);
  });
});

describe("配信停止・削除（G0-3）", () => {
  it("確認メールに配信停止リンクとワンクリック用リンクが付く", async () => {
    await service().register(input());
    expect(sent[0]!.unsubscribeUrl).toMatch(/^https:\/\/ohuro\.example\/unsubscribe\?token=[A-Za-z0-9_-]{43}$/);
    expect(tokenOf(sent[0]!.oneClickUrl)).toBe(tokenOf(sent[0]!.unsubscribeUrl));
    expect(tokenOf(sent[0]!.unsubscribeUrl)).not.toBe(tokenOf(sent[0]!.confirmUrl));
  });

  it("配信停止で解除済みになり、宣伝メールの同意も取り消され、未使用の確認リンクは使えなくなる", async () => {
    const svc = service();
    await svc.register(input({ marketingOptIn: true }));
    const u = tokenOf(sent[0]!.unsubscribeUrl);
    expect((await svc.unsubscribe(u, "unsubscribe")).status).toBe("unsubscribed");
    const [s] = await sql`select unsubscribed_at, marketing_opt_in from waitlist.signups`;
    expect(s!.unsubscribed_at).not.toBeNull();
    expect(s!.marketing_opt_in).toBe(false);
    expect((await svc.confirm(tokenOf(sent[0]!.confirmUrl))).status).toBe("unsubscribed");
    // 2 回目も同じ結果（解除日時は最初のまま）
    advance(1000);
    expect((await svc.unsubscribe(u, "unsubscribe")).status).toBe("unsubscribed");
    const [s2] = await sql`select unsubscribed_at from waitlist.signups`;
    expect(s2!.unsubscribed_at.getTime()).toBe(s!.unsubscribed_at.getTime());
  });

  it("確認済みの登録も配信停止でき、集計では解除済みになる", async () => {
    const svc = service();
    await svc.register(input({ utm: { utm_content: "ad_a_v1" } }));
    await svc.confirm(tokenOf(sent[0]!.confirmUrl));
    await svc.unsubscribe(tokenOf(sent[0]!.unsubscribeUrl), "unsubscribe");
    const [r] = await sql`select signups_confirmed, signups_confirmed_active from waitlist.signup_summary_by_creative`;
    expect([Number(r!.signups_confirmed), Number(r!.signups_confirmed_active)]).toEqual([1, 0]);
  });

  it("削除するとメールアドレスを含む登録データとトークンが消え、同じリンクは以後使えない", async () => {
    const svc = service();
    await svc.register(input());
    const u = tokenOf(sent[0]!.unsubscribeUrl);
    expect((await svc.unsubscribe(u, "delete")).status).toBe("deleted");
    expect(await countSignups()).toBe(0);
    expect((await sql`select count(*)::int as n from waitlist.tokens`)[0]!.n).toBe(0);
    const emailLeft = await sql`select count(*)::int as n from waitlist.events where row_to_json(events)::text ilike '%ohuro-mail.jp%'`;
    expect(emailLeft[0]!.n).toBe(0);
    expect((await svc.unsubscribe(u, "delete")).status).toBe("invalid");
  });

  it("他人の登録は操作できない（改ざん・形式不正・確認用トークンの流用）", async () => {
    const svc = service();
    await svc.register(input());
    const u = tokenOf(sent[0]!.unsubscribeUrl);
    const tampered = (u[0] === "A" ? "B" : "A") + u.slice(1);
    expect((await svc.unsubscribe(tampered, "delete")).status).toBe("invalid");
    expect((await svc.unsubscribe("short", "delete")).status).toBe("invalid");
    expect((await svc.unsubscribe(tokenOf(sent[0]!.confirmUrl), "delete")).status).toBe("invalid");
    expect((await svc.unsubscribe(u, "drop" as never)).status).toBe("invalid");
    expect(await countSignups()).toBe(1);
  });

  it("期限切れの配信停止リンクは使えない", async () => {
    const svc = service();
    await svc.register(input());
    advance(366 * 24 * 60 * 60 * 1000);
    expect((await svc.unsubscribe(tokenOf(sent[0]!.unsubscribeUrl), "unsubscribe")).status).toBe("expired");
  });

  it("再送のたびに新しい配信停止リンクが発行され、古いものも期限内は有効", async () => {
    const svc = service();
    await svc.register(input());
    advance(61_000);
    await svc.register(input());
    expect(sent).toHaveLength(2);
    expect((await svc.unsubscribe(tokenOf(sent[0]!.unsubscribeUrl), "unsubscribe")).status).toBe("unsubscribed");
  });
});

describe("LP に出す登録者数の集計（D-233-1）", () => {
  it("確認まで終えた人だけを数え、未確認・配信停止・削除・テスト登録は数えない", async () => {
    const svc = service();
    const confirmed = async (email: string) => {
      await svc.register(input({ email }));
      const mail = sent.at(-1)!;
      expect((await svc.confirm(tokenOf(mail.confirmUrl))).status).toBe("confirmed");
      return mail;
    };
    expect(await svc.countConfirmedActive()).toBe(0);
    await confirmed("a@ohuro-mail.jp");
    const b = await confirmed("b@ohuro-mail.jp");
    const c = await confirmed("c@ohuro-mail.jp");
    await svc.register(input({ email: "unconfirmed@ohuro-mail.jp" }));
    expect(await svc.countConfirmedActive()).toBe(3);

    await svc.unsubscribe(tokenOf(b.unsubscribeUrl), "unsubscribe");
    expect(await svc.countConfirmedActive()).toBe(2);
    await svc.unsubscribe(tokenOf(c.unsubscribeUrl), "delete");
    expect(await svc.countConfirmedActive()).toBe(1);

    await sql`update waitlist.signups set is_test = true where email_normalized = 'a@ohuro-mail.jp'`;
    expect(await svc.countConfirmedActive()).toBe(0);
  });
});

describe("理由別の件数（Issue #272 A-2・A-3）", () => {
  const reasons = () => metrics.map((m) => (m.metric === "register_result" ? `${m.reason}:${m.source}` : `${m.metric}:${m.reason}`));

  it("登録の結果を理由別に残す: 新規・再送・間隔や上限で送らなかった", async () => {
    const svc = service();
    await svc.register(input()); // 新規
    await svc.register(input()); // 60 秒以内: 送らない
    advance(61_000);
    await svc.register(input({ resend: true })); // 再送ボタン
    advance(61_000);
    await svc.register(input({ resend: true })); // 3 通目
    advance(61_000);
    await svc.register(input({ resend: true })); // 1 日 3 通の上限で送らない
    expect(sent).toHaveLength(3);
    expect(reasons()).toEqual([
      "created:form",
      "resend_throttled:form",
      "resent:resend_button",
      "resent:resend_button",
      "resend_throttled:resend_button",
    ]);
  });

  it("確認済みのアドレスの登録は already_confirmed と数え、送らない", async () => {
    const svc = service();
    await svc.register(input());
    await svc.confirm(tokenOf(sent[0]!.confirmUrl));
    metrics.length = 0;
    advance(61_000);
    await svc.register(input({ resend: true }));
    expect(sent).toHaveLength(1);
    expect(reasons()).toEqual(["already_confirmed:resend_button"]);
  });

  it("再送ボタンからの送信でも、最短間隔・1 日の上限・リンクの無効化は登録と同じ", async () => {
    const svc = service();
    await svc.register(input());
    for (let i = 0; i < 4; i++) {
      advance(61_000);
      await svc.register(input({ resend: true }));
    }
    expect(sent).toHaveLength(3); // 最初の 1 通 + 再送 2 回で上限
    expect((await svc.confirm(tokenOf(sent[0]!.confirmUrl))).status).toBe("superseded"); // 古いリンクは無効
    expect((await svc.confirm(tokenOf(sent[2]!.confirmUrl))).status).toBe("confirmed");
  });

  it("form_submit と仮登録のずれの理由を数えられる: Bot 判定・入力不備・レート制限", async () => {
    const svc = service();
    await svc.register(input({ honeypot: "http://spam" }));
    await svc.register(input({ elapsedMs: 300 }));
    await svc.register(input({ email: "not-an-email" }));
    await svc.register(input({ consent: false }));
    for (let i = 0; i < 11; i++) await svc.register(input({ email: `bulk${i}@ohuro-mail.jp`, clientKey: "203.0.113.9" }));
    const counts = metrics.reduce<Record<string, number>>((acc, m) => ({ ...acc, [m.reason]: (acc[m.reason] ?? 0) + 1 }), {});
    expect(counts).toMatchObject({ bot_honeypot: 1, bot_too_fast: 1, invalid_email: 1, consent_required: 1, rate_limited: 1, created: 10 });
    expect(await countSignups()).toBe(10);
  });

  it("配信停止後の再登録と、メール送信の失敗を区別する", async () => {
    const svc = service();
    await svc.register(input());
    await svc.unsubscribe(tokenOf(sent[0]!.unsubscribeUrl), "unsubscribe");
    advance(61_000);
    await svc.register(input());
    failSend = true;
    await svc.register(input({ email: "other@ohuro-mail.jp" }));
    expect(reasons()).toEqual(["created:form", "resent_after_unsubscribe:form", "email_send_failed:form"]);
  });

  it("確認の失敗を理由別に残す: 形が違う・存在しない・古いリンク・期限切れ・確認済み", async () => {
    const svc = service();
    await svc.register(input());
    advance(61_000);
    await svc.register(input()); // 新しい確認メール。古いリンクは使用済みになる
    metrics.length = 0;
    expect((await svc.confirm("short")).status).toBe("invalid");
    expect((await svc.confirm("B".repeat(43))).status).toBe("invalid");
    expect((await svc.confirm(tokenOf(sent[0]!.confirmUrl))).status).toBe("superseded"); // 古いリンク
    expect((await svc.confirm(tokenOf(sent[1]!.confirmUrl))).status).toBe("confirmed");
    expect((await svc.confirm(tokenOf(sent[1]!.confirmUrl))).status).toBe("already_confirmed");
    expect(metrics.map((m) => m.reason)).toEqual(["invalid_malformed", "invalid_not_found", "invalid_superseded", "confirmed", "already_confirmed"]);

    await svc.register(input({ email: "late@ohuro-mail.jp" }));
    advance(25 * 60 * 60 * 1000);
    metrics.length = 0;
    expect((await svc.confirm(tokenOf(sent.at(-1)!.confirmUrl))).status).toBe("expired");
    expect(metrics.map((m) => m.reason)).toEqual(["expired"]);
  });

  it("記録には、メールアドレス・トークン・送信元の識別子を含めない", async () => {
    const svc = service();
    await svc.register(input({ email: "secret.person@ohuro-mail.jp", clientKey: "203.0.113.77" }));
    await svc.confirm(tokenOf(sent[0]!.confirmUrl));
    await svc.register(input({ email: "secret.person@ohuro-mail.jp", clientKey: "203.0.113.77" }));
    const dump = JSON.stringify(metrics);
    expect(metrics.length).toBeGreaterThanOrEqual(3);
    expect(dump).not.toContain("secret.person");
    expect(dump).not.toContain("203.0.113.77");
    expect(dump).not.toContain(tokenOf(sent[0]!.confirmUrl));
    for (const m of metrics) expect(Object.keys(m).sort()).toEqual(m.metric === "register_result" ? ["metric", "reason", "source"] : ["metric", "reason"]);
  });

  it("確認の結果（戻り値）は従来と同じ形のまま", async () => {
    const svc = service();
    await svc.register(input());
    const r = await svc.confirm(tokenOf(sent[0]!.confirmUrl));
    expect(Object.keys(r).sort()).toEqual(["status", "surveyToken"]);
    expect(await svc.confirm("short")).toEqual({ status: "invalid" });
  });
});

describe("確認リンクの状態: 確認ページの表示と、押したときの結果が一致する（Issue #283）", () => {
  type Svc = ReturnType<typeof service>;
  const DAY = 24 * 60 * 60 * 1000;
  const snapshot = async () => ({
    signups: await sql`select * from waitlist.signups order by id`,
    tokens: await sql`select * from waitlist.tokens order by token_hash`,
    events: await sql`select * from waitlist.events order by id`,
  });
  const link = (i: number) => tokenOf(sent[i]!.confirmUrl);

  const cases: { name: string; prepare: (svc: Svc) => Promise<string>; lookup: string; confirm: string; reason: string }[] = [
    { name: "届いたばかりのリンク", lookup: "usable", confirm: "confirmed", reason: "confirmed", prepare: async (svc) => {
      await svc.register(input());
      return link(0);
    } },
    { name: "確認を終えたリンク", lookup: "already_confirmed", confirm: "already_confirmed", reason: "already_confirmed", prepare: async (svc) => {
      await svc.register(input());
      await svc.confirm(link(0));
      return link(0);
    } },
    { name: "確認を終えてから期限が過ぎたリンク", lookup: "already_confirmed", confirm: "already_confirmed", reason: "already_confirmed", prepare: async (svc) => {
      await svc.register(input());
      await svc.confirm(link(0));
      advance(2 * DAY);
      return link(0);
    } },
    { name: "再送で無効になった古いリンク", lookup: "superseded", confirm: "superseded", reason: "invalid_superseded", prepare: async (svc) => {
      await svc.register(input());
      advance(61_000);
      await svc.register(input());
      return link(0);
    } },
    { name: "古いリンクで、期限も過ぎている", lookup: "superseded", confirm: "superseded", reason: "invalid_superseded", prepare: async (svc) => {
      await svc.register(input());
      advance(61_000);
      await svc.register(input());
      advance(2 * DAY);
      return link(0);
    } },
    { name: "古いリンクだが、新しいリンクで確認を終えている", lookup: "already_confirmed", confirm: "already_confirmed", reason: "already_confirmed", prepare: async (svc) => {
      await svc.register(input());
      advance(61_000);
      await svc.register(input());
      await svc.confirm(link(1));
      return link(0);
    } },
    { name: "期限切れ（ちょうど 24 時間）", lookup: "expired", confirm: "expired", reason: "expired", prepare: async (svc) => {
      await svc.register(input());
      advance(DAY);
      return link(0);
    } },
    { name: "確認の前に配信停止した", lookup: "unsubscribed", confirm: "unsubscribed", reason: "unsubscribed", prepare: async (svc) => {
      await svc.register(input());
      await svc.unsubscribe(tokenOf(sent[0]!.unsubscribeUrl), "unsubscribe");
      return link(0);
    } },
    { name: "確認の後に配信停止した（登録完了とは言わない）", lookup: "unsubscribed", confirm: "unsubscribed", reason: "unsubscribed", prepare: async (svc) => {
      await svc.register(input());
      await svc.confirm(link(0));
      await svc.unsubscribe(tokenOf(sent[0]!.unsubscribeUrl), "unsubscribe");
      return link(0);
    } },
    { name: "配信停止のあと再登録した人の、前のリンク", lookup: "superseded", confirm: "superseded", reason: "invalid_superseded", prepare: async (svc) => {
      await svc.register(input());
      await svc.confirm(link(0));
      await svc.unsubscribe(tokenOf(sent[0]!.unsubscribeUrl), "unsubscribe");
      advance(61_000);
      await svc.register(input());
      return link(0);
    } },
    { name: "登録データを削除した", lookup: "not_found", confirm: "invalid", reason: "invalid_not_found", prepare: async (svc) => {
      await svc.register(input());
      await svc.unsubscribe(tokenOf(sent[0]!.unsubscribeUrl), "delete");
      return link(0);
    } },
    { name: "確認用ではないトークン（配信停止用）", lookup: "not_found", confirm: "invalid", reason: "invalid_not_found", prepare: async (svc) => {
      await svc.register(input());
      return tokenOf(sent[0]!.unsubscribeUrl);
    } },
    { name: "形が違う", lookup: "not_found", confirm: "invalid", reason: "invalid_malformed", prepare: async () => "short" },
  ];

  it.each(cases)("$name → 表示 $lookup・結果 $confirm", async (c) => {
    const svc = service();
    const token = await c.prepare(svc);
    const before = await snapshot();
    expect((await svc.lookupConfirmation(token)).status).toBe(c.lookup);
    expect(await snapshot()).toEqual(before); // 読み取りだけ
    metrics.length = 0;
    expect((await svc.confirm(token)).status).toBe(c.confirm);
    expect(metrics).toEqual([{ metric: "confirm_result", reason: c.reason }]);
    if (c.confirm !== "confirmed") expect(await snapshot()).toEqual(before); // 使えないリンクでは何も変わらない
  });
});
