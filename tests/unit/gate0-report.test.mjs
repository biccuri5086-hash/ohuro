import { describe, expect, it } from "vitest";
import { aggregateSurvey, compareRates, computeRows, parseAdMetricsCsv, rateProblem, renderReport, wilsonInterval } from "../../scripts/report/gate0-report.mjs";

const funnel = [
  { utm_content: "ad_a_v1", lp_sessions: 200, form_view_sessions: 120, form_submit_sessions: 20, signups_created: 18, signups_confirmed: 10 },
  { utm_content: "ad_b_v1", lp_sessions: 0, form_view_sessions: 0, form_submit_sessions: 0, signups_created: 0, signups_confirmed: 0 },
];
const summary = [{ utm_content: "ad_a_v1", signups_confirmed_active: 9 }];

describe("Gate 0 レポート", () => {
  it("CSV を読み、空欄は null（未取得）にする", () => {
    const csv = "# comment\nutm_content,spend_jpy,impressions,clicks\nad_a_v1,5000,10000,250\nad_b_v1,,,\n";
    expect(parseAdMetricsCsv(csv)).toEqual([
      { utm_content: "ad_a_v1", spend: 5000, impressions: 10000, clicks: 250 },
      { utm_content: "ad_b_v1", spend: null, impressions: null, clicks: null },
    ]);
  });
  it("不正な値・列不足はエラー", () => {
    expect(() => parseAdMetricsCsv("utm_content,spend_jpy,impressions,clicks\nad,abc,1,1")).toThrow(/数値/);
    expect(() => parseAdMetricsCsv("utm_content,spend_jpy\nad,1")).toThrow(/列/);
    expect(() => parseAdMetricsCsv("utm_content,spend_jpy,impressions,clicks\nad,-1,1,1")).toThrow(/数値/);
  });
  it("CTR・CPC・登録率・確認済み登録単価を計算し、0 除算は未取得にする", () => {
    const ad = [
      { utm_content: "ad_a_v1", spend: 5000, impressions: 10000, clicks: 250 },
      { utm_content: "ad_b_v1", spend: 5000, impressions: 8000, clicks: 0 },
    ];
    const [a, b] = computeRows({ funnel, summary, adMetrics: ad });
    expect(a.ctr).toBeCloseTo(0.025);
    expect(a.cpc).toBe(20);
    expect(a.registration_rate).toBeCloseTo(0.05);
    expect(a.cost_per_confirmed).toBe(500);
    expect(a.signups_confirmed_active).toBe(9);
    expect(b.cpc).toBeNull();
    expect(b.registration_rate).toBeNull();
    expect(b.cost_per_confirmed).toBeNull();
  });
  it("広告指標が未入力なら推測せず未取得と表示し、合計も未取得", () => {
    const rows = computeRows({ funnel, summary, adMetrics: [] });
    const md = renderReport({ rows, survey: aggregateSurvey([]), generatedAt: "t" });
    expect(md).toContain("| ad_a_v1 | 未取得 | 未取得 | 未取得 | 未取得 | 未取得 | 200 |");
    expect(md).toContain("総広告費: 未取得");
    expect(md).toContain("統計的に十分な市場調査ではありません");
  });
  it("保存済みの回答に継承プロパティ名が混ざっても、件数は数値のまま壊れない（Codex 指摘 PR #31）", () => {
    const s = aggregateSurvey([
      { survey: { intent: "constructor", interests: ["__proto__", "pet"] } },
      { survey: { intent: "constructor", interests: ["pet"] } },
    ]);
    expect(s.counts.intent.constructor).toBe(2);
    expect(s.counts.interests.__proto__).toBe(1);
    expect(s.counts.interests.pet).toBe(2);
  });
  it("アンケートは任意回答者のみの集計と明記し、自由回答の本文は載せない", () => {
    const s = aggregateSurvey([
      { survey: { photo_acceptance: "yes", interests: ["pet", "gacha"], free_text: "秘密の本文" } },
      { survey: { photo_acceptance: "no", interests: ["pet"] } },
    ]);
    expect(s.counts.interests.pet).toBe(2);
    const md = renderReport({ rows: [], survey: s, generatedAt: "t" });
    expect(md).toContain("回答者: 2人");
    expect(md).toContain("登録者全体の意見ではありません");
    expect(md).not.toContain("秘密の本文");
  });
});

describe("サンプル数の限界の表示", () => {
  it("Wilson 区間: 既知の値と一致し、0 件でも区間を返す", () => {
    const [lo, hi] = wilsonInterval(10, 200);
    expect(lo).toBeCloseTo(0.0275, 3);
    expect(hi).toBeCloseTo(0.0896, 3);
    const [lo0, hi0] = wilsonInterval(0, 20);
    expect(lo0).toBe(0);
    expect(hi0).toBeGreaterThan(0.1);
    expect(wilsonInterval(0, 0)).toBeNull();
    // Codex 指摘 PR #33: 確認数が訪問数を上回る・非有限値は算出しない（NaN を出さない）
    expect(wilsonInterval(2, 1)).toBeNull();
    expect(wilsonInterval(Number.NaN, 10)).toBeNull();
    expect(wilsonInterval(1, Number.POSITIVE_INFINITY)).toBeNull();
    expect(rateProblem(2, 1)).toContain("算出不可");
  });
  it("小さな差は優劣不明、データがなければ比較しない", () => {
    expect(compareRates({ utm_content: "ad_a_v1", signups_confirmed: 6, lp_sessions: 100 }, { utm_content: "ad_b_v1", signups_confirmed: 4, lp_sessions: 100 })).toContain("優劣不明");
    expect(compareRates({ utm_content: "ad_a_v1", signups_confirmed: 60, lp_sessions: 200 }, { utm_content: "ad_b_v1", signups_confirmed: 5, lp_sessions: 200 })).toContain("ad_a_v1 が高い傾向");
    expect(compareRates({ utm_content: "ad_a_v1", signups_confirmed: 0, lp_sessions: 0 }, { utm_content: "ad_b_v1", signups_confirmed: 1, lp_sessions: 10 })).toContain("データ不足");
    // 確認数 > 訪問数は「重なる」とは言わず、比較できないと書く
    const bad = compareRates({ utm_content: "ad_a_v1", signups_confirmed: 2, lp_sessions: 1 }, { utm_content: "ad_b_v1", signups_confirmed: 1, lp_sessions: 10 });
    expect(bad).toContain("比較できません");
    expect(bad).toContain("ad_a_v1");
    expect(bad).not.toContain("重なる");
  });
  it("確認数が訪問数を上回る広告は、レポートに NaN を出さず算出不可と書く（Codex 指摘 PR #33）", () => {
    const rows = computeRows({
      funnel: [
        { utm_content: "ad_a_v1", lp_sessions: 1, form_view_sessions: 1, form_submit_sessions: 1, signups_created: 2, signups_confirmed: 2 },
        { utm_content: "ad_b_v1", lp_sessions: 10, form_view_sessions: 5, form_submit_sessions: 2, signups_created: 1, signups_confirmed: 1 },
      ],
      summary: [],
      adMetrics: [],
    });
    expect(rows.find((r) => r.utm_content === "ad_a_v1").registration_rate).toBeNull();
    const md = renderReport({ rows, survey: aggregateSurvey([]), generatedAt: "t" });
    expect(md).not.toContain("NaN");
    expect(md).toContain("ad_a_v1: 確認数が LP 訪問数を上回るため算出不可");
    expect(md).toContain("比較できません");
  });

  it("増額後の広告費（A・B 各 7,000 円）は上限 14,000 円の内として表示する（D-032・Codex 指摘 PR #113）", () => {
    const rows = computeRows({
      funnel: [
        { utm_content: "ad_a_v1", lp_sessions: 100, form_view_sessions: 50, form_submit_sessions: 10, signups_created: 10, signups_confirmed: 10 },
        { utm_content: "ad_b_v1", lp_sessions: 100, form_view_sessions: 50, form_submit_sessions: 10, signups_created: 10, signups_confirmed: 10 },
      ],
      summary: [],
      adMetrics: [
        { utm_content: "ad_a_v1", spend: 7000, impressions: 10000, clicks: 200 },
        { utm_content: "ad_b_v1", spend: 7000, impressions: 10000, clicks: 200 },
      ],
    });
    const md = renderReport({ rows, survey: aggregateSurvey([]), generatedAt: "t" });
    expect(md).toContain("広告費の合計（A・B）: 14,000円（上限 14,000円）");
    expect(md).not.toContain("上限 10,000円");
  });
});

describe("LP 別の内訳（D-233-1）", () => {
  const funnel = (utm_content, lp, confirmed) => ({ utm_content, lp_sessions: lp, form_view_sessions: lp, form_submit_sessions: confirmed, signups_created: confirmed, signups_confirmed: confirmed });
  it("/yado2 の訪問・登録を、ほかの LP と分けて出す", () => {
    const rows = computeRows({ funnel: [funnel("ad_x_v1", 100, 4), funnel("ad_x_v1.yado2", 50, 5), funnel("yado2", 10, 1), funnel("(none)", 20, 2)], summary: [], adMetrics: [] });
    const md = renderReport({ rows, survey: aggregateSurvey([]), generatedAt: "t" });
    expect(md).toContain("| /yado2 | 60 | 6 | 10.0% |");
    expect(md).toContain("| /yado2 以外 | 120 | 6 | 5.0% |");
  });
  it("/yado2 の記録がなければ 0 件で、率は未取得にする", () => {
    const rows = computeRows({ funnel: [funnel("ad_x_v1", 100, 4)], summary: [], adMetrics: [] });
    expect(renderReport({ rows, survey: aggregateSurvey([]), generatedAt: "t" })).toContain("| /yado2 | 0 | 0 | 未取得 |");
  });
});

describe("媒体・配信面・LP 別の内訳（Issue #282）", () => {
  const base = { utm_campaign: "gate0", utm_content: "ad_a_v1", form_view_sessions: "3", form_submit_sessions: "2", signups_created: "1", signups_confirmed: "1" };
  const bySource = [
    { ...base, lp: "yado", utm_source: "ig", utm_term: "instagram_stories", lp_sessions: "12" },
    { ...base, lp: "(none)", utm_source: "instagram", utm_term: "(none)", lp_sessions: "40" },
  ];
  const render = (extra) => renderReport({ rows: computeRows({ funnel, summary, adMetrics: [] }), survey: aggregateSurvey([]), generatedAt: "t", ...extra });

  it("組ごとの件数を並べ、割合は出さず、旧 URL の媒体が別の行になることを書く", () => {
    const md = render({ bySource });
    const old = "| (none) | instagram | gate0 | ad_a_v1 | (none) | 40 | 3 | 2 | 1 | 1 |";
    const now = "| yado | ig | gate0 | ad_a_v1 | instagram_stories | 12 | 3 | 2 | 1 | 1 |";
    expect(md).toContain(`${old}\n${now}`);
    const section = md.split("## 媒体・配信面・LP 別の内訳")[1].split("\n## ")[0];
    expect(section).not.toContain("%");
    expect(section).toContain("判定には使わない");
    expect(section).toContain("同じ Instagram でも別の行");
  });
  it("ビューがない DB では未取得と書き、ほかの表と判定は変わらない", () => {
    const missing = render({ bySource: null });
    expect(missing).toContain("媒体・配信面・LP 別のデータ: 未取得");
    const strip = (md) => md.replace(/## 媒体・配信面・LP 別の内訳[\s\S]*?\n(?=## )/, "");
    expect(strip(render({ bySource }))).toBe(strip(missing));
  });
  it("記録が 0 件でも表の形が崩れない", () => {
    expect(render({ bySource: [] })).toContain("| （記録なし） | — | — | — | — | 0 | 0 | 0 | 0 | 0 |");
  });
});
