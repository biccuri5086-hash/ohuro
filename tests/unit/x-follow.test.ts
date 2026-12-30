import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { XFollow, XFollowView } from "@/components/lp/XFollow";
import { CLIENT_EVENT_NAMES, isClientEventName, isLogOnlyEventName, LOG_ONLY_EVENT_NAMES } from "@/lib/analytics/events";
import { track } from "@/lib/analytics/track";
import { isXProfileEnabled, normalizeXProfileUrl } from "@/lib/x/config";
import { X_FOLLOW_COPY, xFollowNote } from "@/lib/x/copy";
import { createWaitlistService } from "@/server/waitlist/service";

// テスト用の値（所有者が設定する実際の URL とは別。許可される形式の確認用）
const X_URL = "https://x.com/ohuroquest";
const LINE_URL = "https://lin.ee/common-test";

describe("X の URL の検査", () => {
  it("x.com・twitter.com の https（アカウントのパスつき）だけを受け付ける", () => {
    expect(normalizeXProfileUrl("https://x.com/ohuroquest")).toBe("https://x.com/ohuroquest");
    expect(normalizeXProfileUrl("https://twitter.com/ohuroquest")).toBe("https://twitter.com/ohuroquest");
    expect(normalizeXProfileUrl("  https://x.com/ohuroquest  ")).toBe("https://x.com/ohuroquest");
    expect(normalizeXProfileUrl("https://x.com/ohuroquest?s=21")).toBe("https://x.com/ohuroquest?s=21");
  });
  it("未設定・空・空白・http・別のドメイン・スキームの偽装・認証情報・ポートは受け付けない", () => {
    for (const bad of [
      undefined,
      null,
      "",
      "   ",
      "\n",
      1,
      {},
      "http://x.com/ohuroquest",
      "http://twitter.com/ohuroquest",
      "https://example.com/ohuroquest",
      "https://www.x.com/ohuroquest",
      "https://x.com.example.com/ohuroquest",
      "https://notx.com/ohuroquest",
      "https://evil.com/?https://x.com/ohuroquest",
      "https://user:pass@x.com/ohuroquest",
      "https://x.com:8443/ohuroquest",
      "javascript:alert(1)",
      "data:text/html,x",
      "//x.com/ohuroquest",
      "x.com/ohuroquest",
      "https://x.com",
      "https://x.com/",
      `https://x.com/${"a".repeat(3000)}`,
    ]) {
      expect(normalizeXProfileUrl(bad), String(bad)).toBeNull();
    }
  });
  it("isXProfileEnabled は、有効な形式のときだけ true", () => {
    expect(isXProfileEnabled(X_URL)).toBe(true);
    expect(isXProfileEnabled(null)).toBe(false);
    expect(isXProfileEnabled("http://x.com/ohuroquest")).toBe(false);
  });
});

describe("環境変数 NEXT_PUBLIC_X_PROFILE_URL", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });
  async function load(value: string) {
    vi.stubEnv("NEXT_PUBLIC_X_PROFILE_URL", value);
    vi.resetModules();
    return import("@/lib/x/config");
  }
  it("未設定・空・許可されない形式なら機能はオフ、有効な URL ならオンになる", async () => {
    for (const bad of ["", "   ", "http://x.com/ohuroquest", "https://example.com/ohuroquest", "javascript:alert(1)"]) {
      const off = await load(bad);
      expect(off.X_PROFILE_URL, bad).toBeNull();
      expect(off.isXProfileEnabled(), bad).toBe(false);
    }
    const on = await load(X_URL);
    expect(on.X_PROFILE_URL).toBe(X_URL);
    expect(on.isXProfileEnabled()).toBe(true);
  });
});

function findAnchor(node: ReactNode): ReactElement<{ href: string; onClick?: () => void; target?: string; rel?: string }> | null {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findAnchor(child);
      if (hit) return hit;
    }
    return null;
  }
  const el = node as ReactElement<{ children?: ReactNode }>;
  if (el.type === "a") return el as unknown as ReturnType<typeof findAnchor>;
  return findAnchor(el.props?.children);
}

describe("X のリンクと注記（表示）", () => {
  it("URL が設定されていない（環境変数なし）ときは、リンクも注記も出さない（今の表示と同じ）", () => {
    expect(renderToStaticMarkup(createElement(XFollow))).toBe("");
  });
  it("URL があれば、リンク（別タブ・外部サイトの案内つき）と注記を出す", () => {
    const html = renderToStaticMarkup(createElement(XFollowView, { url: X_URL, note: xFollowNote(true) }));
    expect(html).toContain(`href="${X_URL}"`);
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain(X_FOLLOW_COPY.button);
    expect(html).toContain(X_FOLLOW_COPY.external);
    expect(html).toContain("事前登録（メール・LINE）とは別です");
    expect(html).toContain("メールまたは LINE で登録した方にお送りします");
  });
  it("LINE の友だち追加を出していないときは、注記が LINE に触れない", () => {
    expect(xFollowNote(false)).not.toContain("LINE");
    expect(xFollowNote(false)).toContain("事前登録（メール）とは別です");
    expect(xFollowNote(true)).toContain("LINE");
  });
  it("文言は仮で、効果・特典・完了を断定しない。X のフォローは事前登録ではないと書く", () => {
    const all = Object.values(X_FOLLOW_COPY).join("\n");
    expect(X_FOLLOW_COPY.lead).toContain("（仮）");
    for (const word of ["必ず", "確実", "絶対", "科学", "証明", "効果", "完了", "保証", "もらえます", "プレゼント", "ガチャ"]) expect(all).not.toContain(word);
    for (const note of [xFollowNote(true), xFollowNote(false)]) {
      expect(note).toContain("とは別です");
      expect(note).toContain("（予定）");
    }
  });
  it("リンクを押すと、渡された記録の関数が呼ばれる", () => {
    const onClick = vi.fn();
    const anchor = findAnchor(XFollowView({ url: X_URL, note: xFollowNote(false), onClick }));
    expect(anchor?.props.href).toBe(X_URL);
    anchor?.props.onClick?.();
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe("LP の登録欄（メール登録・LINE の導線は変わらない）", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });
  async function renderSignup(env: { line?: string; x?: string }) {
    vi.stubEnv("NEXT_PUBLIC_LINE_ADD_FRIEND_URL", env.line ?? "");
    vi.stubEnv("NEXT_PUBLIC_X_PROFILE_URL", env.x ?? "");
    vi.resetModules();
    const mod = await import("@/components/lp/Tracking");
    return renderToStaticMarkup(createElement(mod.TrackedSignupForm));
  }
  it("どちらも未設定なら、メール登録だけ（LINE も X も出ない）", async () => {
    const html = await renderSignup({});
    expect(html).toContain('type="email"');
    expect(html).not.toContain("data-line-add-friend");
    expect(html).not.toContain("data-x-follow");
  });
  it("X だけ設定しても、サーバーの描画には X を出さない（LINE と同じく、ブラウザで確定してから出す。LINE が後から入って X が動くずれを防ぐ）", async () => {
    const html = await renderSignup({ x: X_URL });
    expect(html).toContain('type="email"');
    expect(html).not.toContain("data-x-follow");
    expect(html).not.toContain("x.com");
    expect(html).not.toContain("data-line-add-friend");
  });
  it("許可されない X の URL なら、設定していないのと同じ（何も出ない）", async () => {
    const html = await renderSignup({ x: "http://x.com/ohuroquest" });
    expect(html).not.toContain("data-x-follow");
    expect(html).not.toContain("x.com");
  });
  it("LINE と X の両方を設定しても、サーバーの描画はメール登録だけ（どちらもブラウザで確定してから出る）", async () => {
    const html = await renderSignup({ line: LINE_URL, x: X_URL });
    expect(html).toContain('type="email"');
    expect(html).not.toContain("data-x-follow");
    expect(html).not.toContain("data-line-add-friend");
  });
  it("XFollow は、環境変数があるときだけ中身の部品を返す（未設定なら null）", async () => {
    vi.stubEnv("NEXT_PUBLIC_X_PROFILE_URL", X_URL);
    vi.resetModules();
    const on = await import("@/components/lp/XFollow");
    expect(on.XFollow()).not.toBeNull();
    vi.stubEnv("NEXT_PUBLIC_X_PROFILE_URL", "");
    vi.resetModules();
    const off = await import("@/components/lp/XFollow");
    expect(off.XFollow()).toBeNull();
  });
  it("並び順: メール登録のフォーム → LINE → X（LINE の部品を変えず、X を最後に足している）", async () => {
    vi.stubEnv("NEXT_PUBLIC_LINE_ADD_FRIEND_URL", LINE_URL);
    vi.stubEnv("NEXT_PUBLIC_X_PROFILE_URL", X_URL);
    vi.resetModules();
    const [{ TrackedSignupForm }, { SignupForm }, { LineAddFriend }, { XFollow: Xf }] = await Promise.all([
      import("@/components/lp/Tracking"),
      import("@/components/lp/SignupForm"),
      import("@/components/lp/LineAddFriend"),
      import("@/components/lp/XFollow"),
    ]);
    const root = TrackedSignupForm() as ReactElement<{ children: ReactElement[] }>;
    expect(root.props.children.map((c) => c.type)).toEqual([SignupForm, LineAddFriend, Xf]);
  });
});

describe("X リンクのクリックの記録（個人情報なし）", () => {
  afterEach(() => vi.unstubAllGlobals());

  function memoryStorage() {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  }

  it("名前・セッションID・UTM・LP の種類・テストかどうかだけを送り、1 つのタブで 1 回だけ送る", () => {
    const sent: Record<string, unknown>[] = [];
    vi.stubGlobal("window", {
      sessionStorage: memoryStorage(),
      location: { search: "?utm_source=instagram&utm_content=ad_a_v1&email=taro%40example.com&x_user=ohuro_taro", pathname: "/yado2" },
    });
    vi.stubGlobal("fetch", (_url: string, init: { body: string }) => {
      sent.push(JSON.parse(init.body));
      return Promise.resolve();
    });
    vi.stubGlobal("crypto", { randomUUID: () => "11111111-2222-3333-4444-555555555555" });
    track("x_click");
    track("x_click");
    expect(sent).toHaveLength(1);
    const body = sent[0]!;
    expect(Object.keys(body).sort()).toEqual(["lp", "name", "sessionId", "test", "utm"]);
    expect(body.name).toBe("x_click");
    expect(body.lp).toBe("yado2");
    expect(body.utm).toEqual({ utm_source: "instagram", utm_content: "ad_a_v1.yado2" });
    expect(JSON.stringify(body)).not.toMatch(/@|taro|example\.com|x_user/);
  });
});

describe("x_click のサーバー側の扱い（DB に保存せず、個人情報なしのログ 1 行）", () => {
  function setup(opts: { rateCount?: number } = {}) {
    const queries: string[] = [];
    const sql = ((first: unknown) => {
      if (Array.isArray(first)) {
        queries.push((first as string[]).join("?"));
        return Promise.resolve([{ count: opts.rateCount ?? 1 }]);
      }
      return { helper: first };
    }) as unknown as Parameters<typeof createWaitlistService>[0]["sql"];
    const logs: string[] = [];
    const service = createWaitlistService({
      sql,
      sender: { send: vi.fn() } as never,
      baseUrl: "https://ohuro.example",
      rateLimitSecret: "x".repeat(32),
      logEvent: (line) => logs.push(line),
      logError: () => {},
    });
    return { service, queries, logs };
  }
  const SID = "abcdefgh12345678";

  it("DB の名前の制約に載っているイベントの一覧は変えない（マイグレーションなし）", () => {
    expect([...CLIENT_EVENT_NAMES]).toEqual(["lp_view", "scroll_50", "cta_click", "form_view", "form_start", "form_submit"]);
    expect(isClientEventName("x_click")).toBe(false);
    expect(isLogOnlyEventName("x_click")).toBe(true);
    expect([...LOG_ONLY_EVENT_NAMES]).toEqual(["line_click", "x_click"]);
    expect(isLogOnlyEventName("x_click2")).toBe(false);
  });

  it("x_click は waitlist.events に挿入せず、ログに名前・UTM・テストかどうかだけを残す", async () => {
    const { service, queries, logs } = setup();
    const r = await service.recordEvent({
      name: "x_click",
      sessionId: SID,
      utm: { utm_source: "instagram", utm_content: "ad_a_v1", utm_campaign: "taro@example.com" },
      test: false,
      clientKey: "203.0.113.77",
    });
    expect(r.status).toBe("recorded");
    expect(queries.some((q) => q.includes("waitlist.events"))).toBe(false);
    expect(logs).toHaveLength(1);
    const line = logs[0]!;
    expect(line.startsWith("[waitlist-event] ")).toBe(true);
    expect(JSON.parse(line.slice("[waitlist-event] ".length))).toEqual({
      event: "x_click",
      utm_source: "instagram",
      utm_content: "ad_a_v1",
      test: false,
    });
    // セッションID・IP・メールアドレス（UTM に紛れ込んだものも）は残らない
    expect(line).not.toContain(SID);
    expect(line).not.toContain("203.0.113.77");
    expect(line).not.toMatch(/@|example\.com|taro/);
  });

  it("回数が多すぎるときは記録しない。LINE のクリックは、これまでどおりログに残す", async () => {
    const b = setup({ rateCount: 10_000 });
    expect((await b.service.recordEvent({ name: "x_click", sessionId: SID, clientKey: "k" })).status).toBe("rate_limited");
    expect(b.logs).toHaveLength(0);
    const c = setup();
    expect((await c.service.recordEvent({ name: "line_click", sessionId: SID, clientKey: "k" })).status).toBe("recorded");
    expect(JSON.parse(c.logs[0]!.slice("[waitlist-event] ".length)).event).toBe("line_click");
  });
});

describe("プライバシーポリシーの X の記載（URL が設定されている場合だけ）", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });
  async function render(x: string) {
    vi.stubEnv("NEXT_PUBLIC_X_PROFILE_URL", x);
    vi.stubEnv("NEXT_PUBLIC_LINE_ADD_FRIEND_URL", "");
    vi.resetModules();
    const mod = await import("@/app/privacy/page");
    return renderToStaticMarkup(mod.default());
  }
  it("URL 未設定・許可されない形式なら、X に関する記載は出ない（これまでの文書のまま）", async () => {
    for (const x of ["", "http://x.com/ohuroquest", "https://example.com/a"]) {
      const html = await render(x);
      expect(html, x).not.toContain("X 社");
      expect(html, x).not.toContain("X（旧 Twitter）の公式アカウントへのリンク");
      expect(html, x).not.toContain("フォローする");
      expect(html, x).toContain("氏名・住所・電話番号・写真は取得しません。");
    }
  });
  it("URL を設定すると、X 社のサービスへ移ることと、X 社の規約・ポリシーの適用を記載する（LINE の章は出ない）", async () => {
    const html = await render(X_URL);
    // LINE を出さないときは、9 章の次の独立した章（10 章）。「改定」は 11 章
    const t = html.replace(/<[^>]+>/g, ""); // 動的な章番号は、描画結果に区切りのコメントが入るため、タグを除いて見る
    expect(t).toContain("10. X（旧 Twitter）の公式アカウントへのリンク");
    expect(t).toContain("11. 改定");
    expect(t).not.toContain("5-3.");
    expect(html).toContain("X 社（X Corp.）のサービスに移ります");
    expect(html).toContain("X 社の利用規約・プライバシーポリシーが適用されます");
    expect(html).toContain("フォロワー数など");
    expect(html).toContain("個人として特定して保存することはなく");
    expect(html).toContain("事前登録（メール確認済み）の人数の判定には使いません");
    expect(html).toContain("X の「フォローする」リンクの押下の記録");
    expect(html).not.toContain("LINE");
  });
});
