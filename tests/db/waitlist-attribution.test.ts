import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createWaitlistService } from "@/server/waitlist/service";
import type { EmailSender } from "@/server/waitlist/email";
import { fetchBySource } from "../../scripts/report/gate0-report.mjs";
import { asRole, createTestDatabase, type Sql } from "./helpers";

// 媒体・配信面・LP の記録（Issue #282）。本番ではコードの公開がマイグレーションの適用より先になるため、列がない DB でも確かめる
const MIGRATION = "20261227090000_waitlist_attribution.sql";
const UTM = { utm_source: "ig", utm_medium: "paid_social", utm_campaign: "gate0", utm_content: "ad_a_v1", utm_term: "instagram_stories" };

let sent: { confirmUrl: string }[] = [];
let ip = 0;
const sender: EmailSender = { async sendConfirmation(m) { sent.push(m); } };
const serviceFor = (sql: Sql, logError?: (m: string) => void) =>
  createWaitlistService({ sql, sender, baseUrl: "https://ohuro.example", rateLimitSecret: "s".repeat(32), logError });
type Service = ReturnType<typeof serviceFor>;
const clientKey = () => `198.51.100.${ip++ % 200}`;
const register = (svc: Service, email: string, extra: Record<string, unknown> = {}) =>
  svc.register({ email, consent: true, elapsedMs: 5000, clientKey: clientKey(), utm: UTM, lp: "yado", ...extra });
const confirmLast = (svc: Service) => svc.confirm(new URL(sent.at(-1)!.confirmUrl).searchParams.get("token")!);
const clear = (sql: Sql) => sql`truncate waitlist.signups, waitlist.tokens, waitlist.events, waitlist.rate_limits restart identity cascade`;

describe("列がある DB（マイグレーションの適用後）", () => {
  let sql: Sql;
  let drop: () => Promise<void>;
  beforeAll(async () => {
    ({ sql, drop } = await createTestDatabase());
  });
  afterAll(async () => {
    await drop?.();
  });
  beforeEach(async () => {
    await clear(sql);
    sent = [];
  });

  it("イベント・登録・確認のすべてに、広告・媒体・配信面・LP が残る", async () => {
    const svc = serviceFor(sql);
    expect((await svc.recordEvent({ name: "lp_view", sessionId: "session-0001", utm: UTM, lp: "yado", clientKey: clientKey() })).status).toBe("recorded");
    await register(svc, "a@ohuro-mail.jp");
    expect((await confirmLast(svc)).status).toBe("confirmed");
    const expected = { utm_source: "ig", utm_content: "ad_a_v1", utm_term: "instagram_stories", lp: "yado" };
    expect(await sql`select utm_source, utm_content, utm_term, lp from waitlist.signups`).toEqual([expected]);
    expect(await sql`select name, utm_source, utm_content, utm_term, lp from waitlist.events order by id`).toEqual(
      ["lp_view", "signup_created", "signup_confirmed"].map((name) => ({ name, ...expected })),
    );
  });

  it("一覧にない LP と、置き換わらなかった動的パラメータは保存しない（記録そのものは残る）", async () => {
    const svc = serviceFor(sql);
    const bad = { utm: { ...UTM, utm_source: "{{site_source_name}}", utm_term: "{{placement}}" }, lp: "/admin" };
    expect((await svc.recordEvent({ name: "lp_view", sessionId: "session-0001", clientKey: clientKey(), ...bad })).status).toBe("recorded");
    await register(svc, "a@ohuro-mail.jp", bad);
    const none = { utm_source: null, utm_content: "ad_a_v1", utm_term: null, lp: null };
    expect(await sql`select utm_source, utm_content, utm_term, lp from waitlist.signups`).toEqual([none]);
    expect(await sql`select distinct utm_source, utm_content, utm_term, lp from waitlist.events`).toEqual([none]);
  });

  it("DB の制約でも、一覧にない LP と 100 文字を超える配信面を拒否する", async () => {
    const at = new Date();
    for (const bad of [{ lp: "yado3" }, { utm_term: "a".repeat(101) }]) {
      await expect(sql`insert into waitlist.events ${sql({ name: "lp_view", ...bad })}`).rejects.toThrow(/check constraint/);
      await expect(
        sql`insert into waitlist.signups ${sql({ email: "a@b.jp", email_normalized: "a@b.jp", consented_at: at, consent_version: "v1", ...bad })}`,
      ).rejects.toThrow(/check constraint/);
    }
    await sql`insert into waitlist.events ${sql({ name: "lp_view", lp: "yado2", utm_term: "a".repeat(100) })}`;
  });

  it("ビューは LP・媒体・キャンペーン・広告・配信面の組ごとに、重複とテストを除外して数える。値なしは (none)", async () => {
    const svc = serviceFor(sql);
    const ev = (name: string, n: number, extra: Record<string, unknown> = {}) =>
      svc.recordEvent({ name, sessionId: `session-000${n}`, utm: UTM, lp: "yado", clientKey: clientKey(), ...extra });
    for (const n of [1, 1, 2]) await ev("lp_view", n); // 同じセッションの 2 回目は数えない
    await ev("form_view", 1);
    await ev("form_submit", 1);
    await ev("lp_view", 3, { test: true });
    await ev("lp_view", 4, { utm: { ...UTM, utm_term: "instagram_feed" } }); // 配信面が違う
    await ev("lp_view", 5, { utm: { ...UTM, utm_source: "fb" } }); // 媒体が違う
    await ev("lp_view", 6, { lp: "home" }); // LP が違う
    await sql`insert into waitlist.events (name, session_id) values ('lp_view', 'session-old1'), ('lp_view', null)`; // 列を足す前の記録・セッションなし
    await register(svc, "a@ohuro-mail.jp");
    await confirmLast(svc);
    await register(svc, "qa+ohuro-test@gmail.com"); // テスト登録は除外
    await register(svc, "b@ohuro-mail.jp", { utm: {}, lp: "yado2" }); // 訪問の記録がない組の登録も行に出る

    const rows = await sql`select * from waitlist.funnel_by_source`;
    const table = Object.fromEntries(
      rows.map((r) => [
        [r.lp, r.utm_source, r.utm_campaign, r.utm_content, r.utm_term].join("|"),
        [r.lp_sessions, r.form_view_sessions, r.form_submit_sessions, r.signups_created, r.signups_confirmed].map(Number),
      ]),
    );
    expect(table).toEqual({
      "yado|ig|gate0|ad_a_v1|instagram_stories": [2, 1, 1, 1, 1],
      "yado|ig|gate0|ad_a_v1|instagram_feed": [1, 0, 0, 0, 0],
      "yado|fb|gate0|ad_a_v1|instagram_stories": [1, 0, 0, 0, 0],
      "home|ig|gate0|ad_a_v1|instagram_stories": [1, 0, 0, 0, 0],
      "(none)|(none)|(none)|(none)|(none)": [1, 0, 0, 0, 0],
      "yado2|(none)|(none)|(none)|(none)": [0, 0, 0, 1, 0],
    });
    expect(await fetchBySource(sql)).toHaveLength(6);
    // 既存のビューは utm_content ごとのまま
    const [a] = await sql`select lp_sessions::int, signups_created::int, signups_confirmed::int from waitlist.funnel_by_creative where utm_content = 'ad_a_v1'`;
    expect(a).toEqual({ lp_sessions: 5, signups_created: 1, signups_confirmed: 1 });
  });

  it("ビューは security_invoker で、service_role だけが読め、書き込みの権限は誰にもない", async () => {
    const [v] = await sql`select reloptions from pg_class where oid = 'waitlist.funnel_by_source'::regclass`;
    expect(v!.reloptions).toContain("security_invoker=true");
    await expect(asRole(sql, "service_role", (tx) => tx.unsafe("select * from waitlist.funnel_by_source"))).resolves.toEqual([]);
    for (const role of ["anon", "authenticated"] as const) {
      await expect(asRole(sql, role, (tx) => tx.unsafe("select * from waitlist.funnel_by_source"))).rejects.toThrow(/permission denied/);
      await expect(asRole(sql, role, (tx) => tx.unsafe("select utm_term, lp from waitlist.events"))).rejects.toThrow(/permission denied/);
    }
  });

  it("service_role で接続しても、列を見つけて保存できる", async () => {
    await asRole(sql, "service_role", async (tx) => {
      const svc = serviceFor(tx as unknown as Sql);
      await svc.recordEvent({ name: "lp_view", sessionId: "session-0001", utm: UTM, lp: "home", clientKey: clientKey() });
      expect(await tx`select utm_term, lp from waitlist.events`).toEqual([{ utm_term: "instagram_stories", lp: "home" }]);
    });
  });
});

describe("列がない DB（コードの公開がマイグレーションの適用より先）", () => {
  let sql: Sql;
  let drop: () => Promise<void>;
  beforeAll(async () => {
    ({ sql, drop } = await createTestDatabase({ omitMigrations: [MIGRATION] }));
  });
  afterAll(async () => {
    await drop?.();
  });

  // 順番に意味がある: 最後のテストでマイグレーションを適用する
  it("登録・イベント・確認が失敗せず、今までの列は保存される。レポートは未取得（null）", async () => {
    expect(await sql`select 1 from information_schema.columns where table_schema = 'waitlist' and column_name in ('utm_term', 'lp')`).toHaveLength(0);
    const errors: string[] = [];
    const svc = serviceFor(sql, (m) => errors.push(m));
    expect((await svc.recordEvent({ name: "lp_view", sessionId: "session-0001", utm: UTM, lp: "yado", clientKey: clientKey() })).status).toBe("recorded");
    expect((await register(svc, "a@ohuro-mail.jp")).status).toBe("accepted");
    expect((await confirmLast(svc)).status).toBe("confirmed");
    expect(await sql`select name, utm_source, utm_content from waitlist.events order by id`).toEqual(
      ["lp_view", "signup_created", "signup_confirmed"].map((name) => ({ name, utm_source: "ig", utm_content: "ad_a_v1" })),
    );
    expect(await sql`select utm_source, confirmed_at is not null as confirmed from waitlist.signups`).toEqual([{ utm_source: "ig", confirmed: true }]);
    expect(await fetchBySource(sql)).toBeNull();
    expect(errors).toEqual([]);
  });

  it("動いている途中でマイグレーションを適用すると、再起動なしで新しい列に保存し始める。適用前の登録の確認も成功する", async () => {
    await clear(sql);
    const svc = serviceFor(sql);
    await register(svc, "before@ohuro-mail.jp");
    await sql.unsafe(readFileSync(`supabase/migrations/${MIGRATION}`, "utf8"));
    expect((await confirmLast(svc)).status).toBe("confirmed");
    await register(svc, "after@ohuro-mail.jp");
    expect(await sql`select email, utm_term, lp from waitlist.signups order by created_at`).toEqual([
      { email: "before@ohuro-mail.jp", utm_term: null, lp: null },
      { email: "after@ohuro-mail.jp", utm_term: "instagram_stories", lp: "yado" },
    ]);
  });
});
