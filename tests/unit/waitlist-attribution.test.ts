import { afterEach, describe, expect, it, vi } from "vitest";
import { track } from "@/lib/analytics/track";
import { sanitizeUtm } from "@/lib/waitlist/validation";
import { captureUtm, readUtmFromSearch, withLpTag } from "@/lib/waitlist/attribution";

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
