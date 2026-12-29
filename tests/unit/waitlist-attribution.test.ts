import { afterEach, describe, expect, it, vi } from "vitest";
import { track } from "@/lib/analytics/track";
import { sanitizeUtm } from "@/lib/waitlist/validation";
import { captureUtm, lpIdFor, readUtmFromSearch, withLpTag } from "@/lib/waitlist/attribution";

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
}

describe("広告流入元（UTM）の取得", () => {
  it("URL の UTM を取り出し、不正な値は捨てる", () => {
    expect(readUtmFromSearch("?utm_source=instagram&utm_content=ad_b_v1&utm_campaign=%3Cx%3E&x=1")).toEqual({
      utm_source: "instagram",
      utm_content: "ad_b_v1",
    });
  });
  it("URL に UTM があれば保存し、同じタブで UTM なしのページに移っても保持する", () => {
    const st = memoryStorage();
    expect(captureUtm("?utm_content=ad_a_v1", st)).toEqual({ utm_content: "ad_a_v1" });
    expect(captureUtm("", st)).toEqual({ utm_content: "ad_a_v1" });
  });
  it("新しい UTM で上書きする（直近の広告を優先）", () => {
    const st = memoryStorage();
    captureUtm("?utm_content=ad_a_v1", st);
    expect(captureUtm("?utm_content=ad_b_v1", st)).toEqual({ utm_content: "ad_b_v1" });
  });
  it("ストレージが使えなくても URL の値で動く", () => {
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(captureUtm("?utm_content=ad_a_v1", broken)).toEqual({ utm_content: "ad_a_v1" });
    expect(captureUtm("", broken)).toEqual({});
    expect(captureUtm("", undefined)).toEqual({});
  });
  it("保存値が改ざんされていても不正な値は使わない", () => {
    const st = memoryStorage();
    st.setItem("ohuro_utm", JSON.stringify({ utm_content: "<script>", utm_source: "ok_src" }));
    expect(captureUtm("", st)).toEqual({ utm_source: "ok_src" });
  });
});

describe("LP の目印（/yado と /yado2 を混ぜない。D-233-1）", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("/yado2 だけに付き、ほかの LP の値は変えない", () => {
    const utm = { utm_source: "instagram", utm_content: "ad_x_v1" };
    expect(withLpTag(utm, "/yado2")).toEqual({ utm_source: "instagram", utm_content: "ad_x_v1.yado2" });
    expect(withLpTag(utm, "/yado2/").utm_content).toBe("ad_x_v1.yado2");
    expect(withLpTag({}, "/yado2")).toEqual({ utm_content: "yado2" });
    for (const path of ["/yado", "/", "/yado2x"]) {
      expect(withLpTag(utm, path)).toEqual(utm);
      expect(withLpTag({}, path)).toEqual({});
    }
  });
  it("長い値でも、サーバーの検査（100文字・許可文字）を通り、目印が残る", () => {
    const v = withLpTag({ utm_content: "a".repeat(100) }, "/yado2");
    expect(v.utm_content).toHaveLength(100);
    expect(v.utm_content!.endsWith(".yado2")).toBe(true);
    expect(sanitizeUtm(v)).toEqual(v);
  });
  it("同じタブで /yado の後に /yado2 を開くと、訪問をそれぞれ1回ずつ、別の値で送る", () => {
    const st = memoryStorage();
    const location = { search: "?utm_content=ad_x_v1", pathname: "/yado" };
    const sent: string[] = [];
    vi.stubGlobal("window", { sessionStorage: st, location });
    vi.stubGlobal("fetch", (_url: string, init: { body: string }) => {
      sent.push(JSON.parse(init.body).utm.utm_content);
      return Promise.resolve();
    });
    track("lp_view");
    track("lp_view");
    location.pathname = "/yado2";
    location.search = "";
    track("lp_view");
    track("lp_view");
    expect(sent).toEqual(["ad_x_v1", "ad_x_v1.yado2"]);
  });
});

describe("媒体・配信面・LP の種類（Issue #282）", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("LP の種類は決まったパスだけ。ほかのページは null", () => {
    expect(lpIdFor("/")).toBe("home");
    expect(lpIdFor("")).toBe("home");
    expect(lpIdFor("/yado")).toBe("yado");
    expect(lpIdFor("/yado2/")).toBe("yado2");
    for (const path of ["/privacy", "/yado2x", "/yado/x", "/constructor", "/YADO"]) expect(lpIdFor(path)).toBeNull();
  });
  it("配信面を読み取り、置き換わらなかった {{placement}} は捨てる", () => {
    expect(readUtmFromSearch("?utm_source=ig&utm_term=instagram_stories")).toEqual({ utm_source: "ig", utm_term: "instagram_stories" });
    expect(readUtmFromSearch("?utm_source={{site_source_name}}&utm_term=%7B%7Bplacement%7D%7D&utm_content=ad_a_v1")).toEqual({ utm_content: "ad_a_v1" });
  });
  it("イベントに配信面と LP の種類を付けて送る。/yado2 の utm_content の目印は今までどおり", () => {
    const location = { search: "?utm_source=ig&utm_content=ad_x_v1&utm_term=instagram_feed", pathname: "/" };
    const sent: { utm: Record<string, string>; lp: string | null }[] = [];
    vi.stubGlobal("window", { sessionStorage: memoryStorage(), location });
    vi.stubGlobal("fetch", (_url: string, init: { body: string }) => {
      sent.push(JSON.parse(init.body));
      return Promise.resolve();
    });
    track("lp_view");
    location.pathname = "/yado2";
    track("lp_view");
    expect(sent.map((s) => [s.lp, s.utm.utm_source, s.utm.utm_content, s.utm.utm_term])).toEqual([
      ["home", "ig", "ad_x_v1", "instagram_feed"],
      ["yado2", "ig", "ad_x_v1.yado2", "instagram_feed"],
    ]);
  });
});
