import { describe, expect, it } from "vitest";
import { GATE0_CRITERIA, SEVEN_DAY_CRITERIA } from "../../scripts/report/gate0-criteria.mjs";
import {
  aggregateAdMetrics,
  aggregateSurvey,
  compareAds,
  computeDaily,
  computeRows,
  evaluate7Day,
  evaluateGate0,
  parseAdMetricsCsv,
  renderReport,
  stageCell,
  surveyStats,
  weekdayJa,
} from "../../scripts/report/gate0-report.mjs";

// Issue #60（G0-15）: 7 日間テストの判断指標・日別表・段階別の通過率（DECISIONS.md D-017）

const funnelRow = (utm_content, lp, created, confirmed, submit = created) => ({
  utm_content,
  lp_sessions: lp,
  form_view_sessions: 0,
  form_submit_sessions: submit,
  signups_created: created,
  signups_confirmed: confirmed,
});
const stageRow = (utm_content, scroll, engaged) => ({
  utm_content,
  scroll_50_sessions: scroll,
  cta_click_sessions: engaged,
  form_start_sessions: 0,
  engaged_sessions: engaged,
});

/** 広告 A・B の行。既定は LP ビュー 60＋40、クリック 60＋60、広告費 5,000＋5,000 */
const rowsOf = ({ lpA = 60, lpB = 40, clicksA = 60, clicksB = 60, spendA = 5000, spendB = 5000, createdA = 6, createdB = 4, confA = 4, confB = 3, stages = true } = {}) =>
  computeRows({
    funnel: [funnelRow("ad_a_v1", lpA, createdA, confA), funnelRow("ad_b_v1", lpB, createdB, confB)],
    summary: [],
    adMetrics: [
      { utm_content: "ad_a_v1", spend: spendA, impressions: 1000, clicks: clicksA },
      { utm_content: "ad_b_v1", spend: spendB, impressions: 1000, clicks: clicksB },
    ],
    stages: stages ? [stageRow("ad_a_v1", 30, 12), stageRow("ad_b_v1", 20, 8)] : null,
  });

const check = (ev, label) => ev.checks.find((c) => c.label === label);

describe("判断指標の設定値（D-017）", () => {
  it("数値の基準は CPC 100 円・確認率 50% だけで、ほかは基準未設定（null）。LP ビューの下限は 50（仮）", () => {
    expect(SEVEN_DAY_CRITERIA).toMatchObject({
      strongCpcMaxJpy: 100,
      confirmSuspectBelowRate: 0.5,
      minLpViews: 50,
      lpArrivalMinRate: null,
      scroll50MinRate: null,
      engagedMinRate: null,
      signupMinRate: null,
    });
    expect(Object.isFrozen(SEVEN_DAY_CRITERIA)).toBe(true);
  });

  it("最終基準（D-013）の値は変えていない（広告費の上限だけ D-032 で 14,000 円）", () => {
    expect(GATE0_CRITERIA).toMatchObject({ minConfirmed: 20, maxCostPerConfirmedJpy: 500, adBudgetJpy: 14000 });
  });
});

describe("広告指標 CSV の date 列と合計行（D-017）", () => {
  it("既存の形式（date 列なし）は、これまでどおり読める", () => {
    const parsed = parseAdMetricsCsv("utm_content,spend_jpy,impressions,clicks\nad_a_v1,100,10,2\n");
    expect(parsed).toEqual([{ utm_content: "ad_a_v1", spend: 100, impressions: 10, clicks: 2 }]);
    expect(aggregateAdMetrics(parsed)).toEqual({
      perAd: [{ utm_content: "ad_a_v1", spend: 100, impressions: 10, clicks: 2 }],
      daily: [],
      csvTotal: null,
    });
  });

  it("日別の行を広告別に合計し、日別は広告 A・B を合計する。合計行は広告別に混ぜない", () => {
    const csv = [
      "date,utm_content,spend_jpy,impressions,clicks",
      "2026-12-07,ad_a_v1,700,1000,8",
      "2026-12-07,ad_b_v1,700,900,6",
      "2026-12-08,ad_a_v1,600,800,5",
      "2026-12-08,ad_b_v1,800,1000,9",
      ",合計,2800,3700,28",
    ].join("\n");
    const ad = aggregateAdMetrics(parseAdMetricsCsv(csv));
    expect(ad.perAd).toEqual([
      { utm_content: "ad_a_v1", spend: 1300, impressions: 1800, clicks: 13 },
      { utm_content: "ad_b_v1", spend: 1500, impressions: 1900, clicks: 15 },
    ]);
    expect(ad.daily).toEqual([
      { date: "2026-12-07", spend: 1400, impressions: 1900, clicks: 14 },
      { date: "2026-12-08", spend: 1400, impressions: 1800, clicks: 14 },
    ]);
    expect(ad.csvTotal).toEqual({ spend: 2800, impressions: 3700, clicks: 28 });
  });

  it("期間の合計の行（date が空）があれば、それを広告別の値に使う", () => {
    const csv = "date,utm_content,spend_jpy,impressions,clicks\n2026-12-07,ad_a_v1,700,1000,8\n,ad_a_v1,5000,9000,70\n";
    expect(aggregateAdMetrics(parseAdMetricsCsv(csv)).perAd).toEqual([{ utm_content: "ad_a_v1", spend: 5000, impressions: 9000, clicks: 70 }]);
  });

  it("日別の行に 1 日でも空欄があれば、広告別の合計は未取得（推測で埋めない）", () => {
    const csv = "date,utm_content,spend_jpy,impressions,clicks\n2026-12-07,ad_a_v1,700,1000,8\n2026-12-08,ad_a_v1,,,\n";
    expect(aggregateAdMetrics(parseAdMetricsCsv(csv)).perAd[0]).toMatchObject({ spend: null, clicks: null });
  });

  it("ある日の行が欠けた広告は、期間の合計を未取得にする（欠落を 0 とみなさない。Codex 指摘 PR #76）", () => {
    const csv = [
      "date,utm_content,spend_jpy,impressions,clicks",
      "2026-12-07,ad_a_v1,700,1000,8",
      "2026-12-07,合計,1500,2000,16",
      "2026-12-08,ad_a_v1,600,800,5",
      "2026-12-08,ad_b_v1,800,1000,9",
    ].join("\n");
    const ad = aggregateAdMetrics(parseAdMetricsCsv(csv));
    expect(ad.perAd).toEqual([
      { utm_content: "ad_a_v1", spend: 1300, impressions: 1800, clicks: 13 },
      { utm_content: "ad_b_v1", spend: null, impressions: null, clicks: null },
    ]);
    // 1 日目は B の行がないため、その日の合計行を使う。2 日目は A・B の合計
    expect(ad.daily).toEqual([
      { date: "2026-12-07", spend: 1500, impressions: 2000, clicks: 16 },
      { date: "2026-12-08", spend: 1400, impressions: 1800, clicks: 14 },
    ]);
    // 合計行もない日は未取得
    const noTotal = aggregateAdMetrics(parseAdMetricsCsv(csv.replace("2026-12-07,合計,1500,2000,16\n", "")));
    expect(noTotal.daily[0]).toEqual({ date: "2026-12-07", spend: null, impressions: null, clicks: null });
    // 未取得の広告費は、最終基準の照合でも推測せず判断保留になる
    const rows = computeRows({ funnel: [], summary: [], adMetrics: ad.perAd });
    expect(evaluateGate0({ rows, stats: surveyStats([]) }).candidate).toMatch(/^判断保留の候補/);
  });

  it("配信がなかった日を 0 で入力すれば、期間の合計に含める", () => {
    const csv = "date,utm_content,spend_jpy,impressions,clicks\n2026-12-07,ad_a_v1,700,1000,8\n2026-12-07,ad_b_v1,0,0,0\n2026-12-08,ad_b_v1,800,1000,9\n2026-12-08,ad_a_v1,0,0,0\n";
    expect(aggregateAdMetrics(parseAdMetricsCsv(csv)).perAd).toEqual([
      { utm_content: "ad_a_v1", spend: 700, impressions: 1000, clicks: 8 },
      { utm_content: "ad_b_v1", spend: 800, impressions: 1000, clicks: 9 },
    ]);
  });

  it("日付の形式が違う・同じ広告と日の二重入力はエラー", () => {
    expect(() => parseAdMetricsCsv("date,utm_content,spend_jpy,impressions,clicks\n12/07,ad_a_v1,1,1,1")).toThrow(/YYYY-MM-DD/);
    expect(() => parseAdMetricsCsv("date,utm_content,spend_jpy,impressions,clicks\n2026-02-30,ad_a_v1,1,1,1")).toThrow(/YYYY-MM-DD/);
    const dup = "date,utm_content,spend_jpy,impressions,clicks\n2026-12-07,ad_a_v1,1,1,1\n2026-12-07,ad_a_v1,2,2,2";
    expect(() => aggregateAdMetrics(parseAdMetricsCsv(dup))).toThrow(/2 つ/);
  });
});

describe("段階別の件数と通過率（分母は LP ビュー）", () => {
  it("件数と LP ビューに対する割合を出し、LP ビューを上回る件数は算出不可", () => {
    expect(stageCell(30, 60)).toBe("30（50.0%）");
    expect(stageCell(61, 60)).toBe("61（算出不可）");
    expect(stageCell(3, 0)).toBe("3（未取得）");
    expect(stageCell(null, 60)).toBe("未取得");
  });

  it("レポートの表に単位（セッション・登録）を書き、段階の計測を取得していなければ未取得と書く", () => {
    const md = renderReport({ rows: rowsOf(), survey: aggregateSurvey([]), generatedAt: "t" });
    expect(md).toContain("LP ビュー（セッション）");
    expect(md).toContain("仮登録（登録）");
    expect(md).toContain("| ad_a_v1 | 60 | 30（50.0%） | 12（20.0%） | 6（10.0%） | 6（10.0%） | 4（6.7%） |");
    const missing = renderReport({ rows: rowsOf({ stages: false }), survey: aggregateSurvey([]), generatedAt: "t" });
    expect(missing).toContain("| ad_a_v1 | 60 | 未取得 | 未取得 | 6（10.0%） |");
  });
});

describe("日別の件数表", () => {
  it("曜日を付け、広告 A・B を合計して累計を出す。広告以外の流入は含めない", () => {
    expect(weekdayJa("2026-12-07")).toBe("月");
    const day = (d, utm, lp, created, confirmed) => ({
      day: d,
      utm_content: utm,
      lp_sessions: lp,
      scroll_50_sessions: 1,
      engaged_sessions: 1,
      form_submit_sessions: created,
      signups_created: created,
      signups_confirmed: confirmed,
      surveys_answered: 0,
    });
    const daily = computeDaily({
      dbDaily: [day("2026-12-07", "ad_a_v1", 10, 2, 0), day("2026-12-07", "ad_b_v1", 5, 1, 0), day("2026-12-08", "ad_a_v1", 8, 1, 2), day("2026-12-08", "(none)", 99, 9, 9)],
      adDaily: [{ date: "2026-12-07", spend: 1400, impressions: 1, clicks: 20 }],
    });
    expect(daily).toHaveLength(2);
    expect(daily[0]).toMatchObject({ day: "2026-12-07", weekday: "月", spend: 1400, clicks: 20, lp_sessions: 15, cum_lp_sessions: 15, cum_signups_created: 3 });
    expect(daily[1]).toMatchObject({ day: "2026-12-08", weekday: "火", spend: null, lp_sessions: 8, cum_lp_sessions: 23, cum_signups_confirmed: 2 });
  });

  it("1 マスの割合は出さず、確認率は累計で見る旨を書く", () => {
    const daily = computeDaily({ adDaily: [{ date: "2026-12-07", spend: 1400, impressions: 1, clicks: 20 }] });
    const md = renderReport({ rows: rowsOf(), survey: aggregateSurvey([]), generatedAt: "t", daily });
    expect(md).toContain("| 2026-12-07（月） | 1,400円 | 20 | 0 |");
    expect(md).toContain("1 マスの割合は出さない");
    expect(md).toContain("確認率は期間の累計で見る");
  });
});

describe("7 日間テストの判断指標", () => {
  it("CPC 100 円以下は「引きが強い」目安。基準未設定の指標は観察のみ", () => {
    const ev = evaluate7Day({ rows: rowsOf({ spendA: 6000, spendB: 6000 }) }); // 12,000 円 ÷ 120 クリック
    expect(check(ev, "実測 CPC")).toMatchObject({ value: "100円", status: "目安を満たす（引きが強い候補）" });
    expect(check(evaluate7Day({ rows: rowsOf({ spendA: 6100, spendB: 6000 }) }), "実測 CPC").status).toBe("目安に届かない");
    expect(check(ev, "LP 到達率")).toMatchObject({ value: "83.3%（100/120）", status: "観察のみ（基準未設定）" });
    expect(check(ev, "50% スクロール率")).toMatchObject({ value: "50.0%（50/100）", status: "観察のみ（基準未設定）" });
    expect(check(ev, "ボタン押下・入力開始の率").status).toBe("観察のみ（基準未設定）");
    expect(check(ev, "仮登録率")).toMatchObject({ value: "10.0%（10/100）", status: "観察のみ（基準未設定）" });
  });

  it("メール確認率（累計）が 50% 未満なら不達・案内不備の疑い。50% ちょうどは当たらない", () => {
    expect(check(evaluate7Day({ rows: rowsOf({ confA: 2, confB: 2 }) }), "メール確認率（累計）").status).toBe("要確認（メール不達・案内不備の疑い）");
    expect(check(evaluate7Day({ rows: rowsOf({ confA: 3, confB: 2 }) }), "メール確認率（累計）")).toMatchObject({
      value: "50.0%（5/10）",
      status: "疑いの目安に当たらない",
    });
  });

  it("LP ビューが下限 50（仮）未満なら判断保留の候補", () => {
    expect(evaluate7Day({ rows: rowsOf({ lpA: 30, lpB: 19 }) }).candidate).toMatch(/^判断保留の候補（広告 A・B の LP ビューが 49/);
    expect(evaluate7Day({ rows: rowsOf({ lpA: 30, lpB: 20 }) }).candidate).toMatch(/^所見の候補/);
  });

  it("広告指標が未取得なら CPC・到達率は判断できない（推測しない）。LP ビューがクリックを上回れば算出不可", () => {
    const rows = computeRows({ funnel: [funnelRow("ad_a_v1", 80, 1, 1), funnelRow("ad_b_v1", 0, 0, 0)], summary: [], adMetrics: [], stages: [] });
    const ev = evaluate7Day({ rows });
    expect(check(ev, "実測 CPC").status).toMatch(/^判断できない/);
    expect(check(ev, "LP 到達率")).toMatchObject({ value: "未取得", status: "判断できない" });
    const over = evaluate7Day({ rows: rowsOf({ clicksA: 30, clicksB: 30 }) });
    expect(check(over, "LP 到達率").value).toMatch(/^算出不可/);
  });

  it("基準を設定すれば目安と照合する（設定は配信前に限る）", () => {
    const ev = evaluate7Day({ rows: rowsOf(), criteria: { ...SEVEN_DAY_CRITERIA, scroll50MinRate: 0.6 } });
    expect(check(ev, "50% スクロール率").status).toBe("目安未満");
  });

  it("最終基準（D-013）の照合結果は変わらない", () => {
    const rows = rowsOf();
    const before = evaluateGate0({ rows, stats: surveyStats([]) });
    renderReport({ rows, survey: aggregateSurvey([]), generatedAt: "t" });
    expect(evaluateGate0({ rows, stats: surveyStats([]) })).toEqual(before);
    expect(before.checks.map((c) => c.label)).toEqual([
      "確認済み登録人数",
      "確認済み登録単価",
      "LP 登録率（参考指標）",
      "アンケート有効回答",
      "課題該当率",
      "写真 2 回撮影の許容率",
      "登録機能と計測に重大な不具合がない",
    ]);
  });

  it("レポートに別枠であることと、判断は所有者が行うことを書く", () => {
    const md = renderReport({ rows: rowsOf(), survey: aggregateSurvey([]), generatedAt: "t" });
    expect(md).toContain("## 7 日間テストの判断指標（DECISIONS.md D-017）");
    expect(md).toContain("合否には使いません");
    expect(md).toContain("判断は所有者が行います");
    expect(md).not.toContain("NaN");
  });
});

describe("広告 A/B の比較（優劣を断定しない）", () => {
  const a = { utm_content: "ad_a_v1", lp_sessions: 200, signups_confirmed: 60 };
  const b = { utm_content: "ad_b_v1", lp_sessions: 200, signups_confirmed: 5 };

  it("各広告のクリックが少ない、または未取得なら比較しない", () => {
    expect(compareAds({ ...a, clicks: 49 }, { ...b, clicks: 100 })).toBe("比較できません（クリックが 50（仮）未満、または未取得: ad_a_v1）");
    expect(compareAds({ ...a, clicks: null }, { ...b, clicks: null })).toContain("ad_a_v1・ad_b_v1");
  });

  it("クリックが足りても「傾向」までで、統計的に十分でない旨をレポートに残す", () => {
    expect(compareAds({ ...a, clicks: 50 }, { ...b, clicks: 50 })).toContain("ad_a_v1 が高い傾向");
    const md = renderReport({ rows: rowsOf(), survey: aggregateSurvey([]), generatedAt: "t" });
    expect(md).toContain("統計的に十分ではなく、優劣は断定しない");
    expect(md).not.toMatch(/(が優れ|が勝|が有効)/);
  });
});
