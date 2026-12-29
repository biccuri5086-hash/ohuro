import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LineAddFriend, LineAddFriendView } from "@/components/lp/LineAddFriend";
import { CLIENT_EVENT_NAMES, isClientEventName, isLogOnlyEventName, LOG_ONLY_EVENT_NAMES } from "@/lib/analytics/events";
import { track } from "@/lib/analytics/track";
import {
  isLineAddFriendEnabled,
  LINE_ADD_FRIEND_URL_BY_CONTENT,
  normalizeLineUrl,
  resolveLineAddFriendUrl,
  type LineAddFriendConfig,
} from "@/lib/line/config";
import { LINE_ADD_FRIEND_COPY } from "@/lib/line/copy";
import { sanitizeUtm } from "@/lib/waitlist/validation";
import { createWaitlistService } from "@/server/waitlist/service";

// テスト用の URL（実在する友だち追加 URL ではない）
const COMMON = "https://lin.ee/common-test";
const AD_A = "https://lin.ee/ad-a-test";
const config = (over: Partial<LineAddFriendConfig> = {}): LineAddFriendConfig => ({
  commonUrl: COMMON,
  byContent: { ad_a_v1: AD_A },
  ...over,
});

describe("友だち追加 URL の検査", () => {
  it("許可されたホストの https URL だけを受け付ける", () => {
    expect(normalizeLineUrl("https://lin.ee/abc")).toBe("https://lin.ee/abc");
    expect(normalizeLineUrl("https://line.me/R/ti/p/@abc")).toBe("https://line.me/R/ti/p/@abc");
    expect(normalizeLineUrl("https://page.line.me/abc?openQrModal=true")).toBe("https://page.line.me/abc?openQrModal=true");
    expect(normalizeLineUrl("  https://lin.ee/abc  ")).toBe("https://lin.ee/abc");
  });
  it("未設定・空・http・別のホスト・認証情報つき・スキームの偽装は受け付けない", () => {
    for (const bad of [
      undefined,
      null,
      "",
      "   ",
      1,
      "http://lin.ee/abc",
      "https://example.com/abc",
      "https://lin.ee.example.com/abc",
      "https://evil.com/?https://lin.ee/abc",
      "https://user:pass@lin.ee/abc",
      "javascript:alert(1)",
      "//lin.ee/abc",
      "lin.ee/abc",
      `https://lin.ee/${"a".repeat(3000)}`,
    ]) {
      expect(normalizeLineUrl(bad)).toBeNull();
    }
  });
});

describe("URL の切り替え（utm_content。対応表は設定値）", () => {
  it("共通 URL が未設定なら何も出さない（対応表があっても機能ごとオフ）", () => {
    expect(resolveLineAddFriendUrl(undefined, config({ commonUrl: undefined }))).toBeNull();
    expect(resolveLineAddFriendUrl("ad_a_v1", config({ commonUrl: undefined }))).toBeNull();
    expect(resolveLineAddFriendUrl("ad_a_v1", config({ commonUrl: "" }))).toBeNull();
    expect(resolveLineAddFriendUrl("ad_a_v1", config({ commonUrl: "http://lin.ee/x" }))).toBeNull();
    expect(isLineAddFriendEnabled(config({ commonUrl: undefined }))).toBe(false);
    expect(isLineAddFriendEnabled(config({ commonUrl: "https://example.com/x" }))).toBe(false);
  });
  it("共通 URL を設定すると出る", () => {
    expect(isLineAddFriendEnabled(config())).toBe(true);
    expect(resolveLineAddFriendUrl(undefined, config())).toBe(COMMON);
  });
  it("utm_content が対応表にあれば、その広告用の URL に切り替わる", () => {
    expect(resolveLineAddFriendUrl("ad_a_v1", config())).toBe(AD_A);
  });
  it("対応表にない utm_content・utm_content なしは、共通 URL を使う", () => {
    expect(resolveLineAddFriendUrl("ad_unknown", config())).toBe(COMMON);
    expect(resolveLineAddFriendUrl("", config())).toBe(COMMON);
    expect(resolveLineAddFriendUrl(undefined, config())).toBe(COMMON);
  });
  it("対応表の値が不正（許可されない URL）なら、共通 URL に戻す", () => {
    expect(resolveLineAddFriendUrl("ad_a_v1", config({ byContent: { ad_a_v1: "https://example.com/x" } }))).toBe(COMMON);
  });
  it("Object のもとからある名前（constructor など）で、対応表以外の値を引かない", () => {
    for (const key of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
      expect(resolveLineAddFriendUrl(key, config())).toBe(COMMON);
    }
  });
  it("実際の対応表: すべての値が許可された URL で、キーは utm_content として使える形（空のままでもよい）", () => {
    for (const [key, url] of Object.entries(LINE_ADD_FRIEND_URL_BY_CONTENT)) {
      expect(normalizeLineUrl(url), key).not.toBeNull();
      expect(sanitizeUtm({ utm_content: key }).utm_content, key).toBe(key);
    }
  });
});

describe("環境変数 NEXT_PUBLIC_LINE_ADD_FRIEND_URL", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });
  it("未設定なら機能はオフ、設定すればオンになる", async () => {
    vi.stubEnv("NEXT_PUBLIC_LINE_ADD_FRIEND_URL", "");
    vi.resetModules();
    const off = await import("@/lib/line/config");
    expect(off.isLineAddFriendEnabled()).toBe(false);
    expect(off.resolveLineAddFriendUrl("ad_a_v1", off.LINE_ADD_FRIEND_CONFIG)).toBeNull();

    vi.stubEnv("NEXT_PUBLIC_LINE_ADD_FRIEND_URL", COMMON);
    vi.resetModules();
    const on = await import("@/lib/line/config");
    expect(on.isLineAddFriendEnabled()).toBe(true);
    expect(on.resolveLineAddFriendUrl("ad_unknown", on.LINE_ADD_FRIEND_CONFIG)).toBe(COMMON);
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

describe("LINE のボタンと注記（表示）", () => {
  it("URL が設定されていない（環境変数なし）ときは、ボタンも注記も出さない", () => {
    expect(renderToStaticMarkup(createElement(LineAddFriend))).toBe("");
  });
  it("URL があれば、ボタン（別タブで開くリンク）と注記を出す", () => {
    const html = renderToStaticMarkup(createElement(LineAddFriendView, { url: COMMON }));
    expect(html).toContain(`href="${COMMON}"`);
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain(LINE_ADD_FRIEND_COPY.button);
    expect(html).toContain("リリース時のお知らせをお送りします（不要な場合はいつでもブロックできます）");
  });
  it("文言は仮で、効果・特典・完了を断定しない。メール登録とは別の手続きと書く", () => {
    const all = Object.values(LINE_ADD_FRIEND_COPY).join("\n");
    expect(LINE_ADD_FRIEND_COPY.lead).toContain("（仮）");
    // 「特典」は、#302 で「特典のご案内（予定）」と触れる（相談役の指定）。特典の中身・条件（プレゼント・ガチャ・無料）は書かない
    for (const word of ["プレゼント", "ガチャ", "必ず", "確実", "科学", "証明", "効果", "完了", "無料"]) expect(all).not.toContain(word);
    expect(LINE_ADD_FRIEND_COPY.note).toContain("メール登録とは別の手続き");
    expect(LINE_ADD_FRIEND_COPY.note).toContain("特典のご案内も、こちらでお送りする予定です（仮）");
  });
  it("ボタンを押すと、渡された記録の関数が呼ばれる", () => {
    const onClick = vi.fn();
    const tree = LineAddFriendView({ url: COMMON, onClick });
    const anchor = findAnchor(tree);
    expect(anchor?.props.href).toBe(COMMON);
    anchor?.props.onClick?.();
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe("LINE ボタンのクリックの記録（個人情報なし）", () => {
  afterEach(() => vi.unstubAllGlobals());

  function memoryStorage() {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  }

  it("名前・セッションID・UTM・LP の種類・テストかどうかだけを送り、1 つのタブで 1 回だけ送る", () => {
    const sent: Record<string, unknown>[] = [];
    vi.stubGlobal("window", {
      sessionStorage: memoryStorage(),
      location: { search: "?utm_source=instagram&utm_content=ad_a_v1&email=taro%40example.com&line_id=U1234", pathname: "/yado2" },
    });
    vi.stubGlobal("fetch", (_url: string, init: { body: string }) => {
      sent.push(JSON.parse(init.body));
      return Promise.resolve();
    });
    vi.stubGlobal("crypto", { randomUUID: () => "11111111-2222-3333-4444-555555555555" });
    track("line_click");
    track("line_click");
    expect(sent).toHaveLength(1);
    const body = sent[0]!;
    expect(Object.keys(body).sort()).toEqual(["lp", "name", "sessionId", "test", "utm"]);
    expect(body.name).toBe("line_click");
    expect(body.lp).toBe("yado2");
    expect(body.utm).toEqual({ utm_source: "instagram", utm_content: "ad_a_v1.yado2" });
    const text = JSON.stringify(body);
    expect(text).not.toMatch(/@|taro|example\.com|U1234|line_id/);
  });
});

describe("line_click のサーバー側の扱い（DB に保存せず、個人情報なしのログ 1 行）", () => {
  function setup(opts: { rateCount?: number } = {}) {
    const queries: string[] = [];
    const sql = ((first: unknown) => {
      if (Array.isArray(first)) {
        queries.push((first as string[]).join("?"));
        return Promise.resolve([{ count: opts.rateCount ?? 1 }]);
      }
      return { helper: first }; // sql({...}) の挿入用ヘルパー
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
    expect(isClientEventName("line_click")).toBe(false);
    expect(isLogOnlyEventName("line_click")).toBe(true);
    expect([...LOG_ONLY_EVENT_NAMES]).toEqual(["line_click", "x_click"]); // x_click は Issue #278 で追加
    expect(isLogOnlyEventName("lp_view")).toBe(false);
    expect(isLogOnlyEventName("signup_confirmed")).toBe(false);
  });

  it("line_click は waitlist.events に挿入せず、ログに名前・UTM・テストかどうかだけを残す", async () => {
    const { service, queries, logs } = setup();
    const r = await service.recordEvent({
      name: "line_click",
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
      event: "line_click",
      utm_source: "instagram",
      utm_content: "ad_a_v1",
      test: false,
    });
    // セッションID・IP・メールアドレス（UTM に紛れ込んだものも）・LINE の ID は残らない
    expect(line).not.toContain(SID);
    expect(line).not.toContain("203.0.113.77");
    expect(line).not.toMatch(/@|example\.com|taro/);
  });

  it("不正な名前・セッションIDは無効。回数が多すぎるときは記録しない", async () => {
    const a = setup();
    expect((await a.service.recordEvent({ name: "line_click2", sessionId: SID, clientKey: "k" })).status).toBe("invalid");
    expect((await a.service.recordEvent({ name: "line_click", sessionId: "x", clientKey: "k" })).status).toBe("invalid");
    expect(a.logs).toHaveLength(0);
    const b = setup({ rateCount: 10_000 });
    expect((await b.service.recordEvent({ name: "line_click", sessionId: SID, clientKey: "k" })).status).toBe("rate_limited");
    expect(b.logs).toHaveLength(0);
  });

  it("DB のイベント（lp_view）は、これまでどおり waitlist.events に保存し、ログは出さない", async () => {
    const { service, queries, logs } = setup();
    const r = await service.recordEvent({ name: "lp_view", sessionId: SID, clientKey: "k" });
    expect(r.status).toBe("recorded");
    expect(queries.some((q) => q.includes("insert into waitlist.events"))).toBe(true);
    expect(logs).toHaveLength(0);
  });
});

describe("プライバシーポリシーの LINE の記載（URL が設定されている場合だけ）", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });
  async function render(url: string) {
    vi.stubEnv("NEXT_PUBLIC_LINE_ADD_FRIEND_URL", url);
    vi.resetModules();
    const mod = await import("@/app/privacy/page");
    return renderToStaticMarkup(mod.default());
  }
  it("URL 未設定なら、LINE に関する記載は出ない（これまでの文書のまま）", async () => {
    const html = await render("");
    expect(html).not.toContain("LINE");
    expect(html).toContain("氏名・住所・電話番号・写真は取得しません。");
  });
  it("URL を設定すると、LINE 公式アカウントにおける情報の取り扱い（10 章）と、LINEヤフー株式会社の規約・ポリシーの適用を記載する", async () => {
    const html = await render(COMMON);
    expect(html).toContain("LINE公式アカウントにおける情報の取り扱い");
    expect(html).toContain("同社の利用規約・プライバシーポリシーが適用されます");
    expect(html).toContain("事前登録（メール確認済み）の人数の判定には使いません");
    expect(html).toContain("ブロックすると、いつでも配信を停止できます");
  });
});
