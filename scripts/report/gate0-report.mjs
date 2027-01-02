#!/usr/bin/env node
// Gate 0 需要検証レポートの生成（EXPERIMENT_PLAN.md 4章）。
// - DB（waitlist スキーマ）の集計ビューと、Meta 広告マネージャーから手入力した広告指標（CSV）を突き合わせる
// - 取得できていない数値は推測で埋めず「未取得」と表示する
// - 少額テストの結果であり、統計的に十分な市場調査ではないことを明記する
//
// 使い方:
//   REPORT_DATABASE_URL=postgres://... node scripts/report/gate0-report.mjs docs/gates/gate0_ad_metrics.csv > report.md
// 判定ルール（暫定・D-013）と 7 日間テストの判断指標（D-017）は gate0-criteria.mjs。照合結果は「判定の候補」の下書きで、判定は所有者が行う。
// REPORT_DATABASE_URL は読み取りに使う（書き込みはしない）。

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { AD_IDS, GATE0_CRITERIA, SEVEN_DAY_CRITERIA, SURVEY_RULES } from "./gate0-criteria.mjs";

import { ADS_V2 } from "../ads/ads.config.mjs";

const NA = "未取得";

/** CSV で「全広告の合計」を表す行の utm_content（Meta の書き出しの合計行など）。広告別の集計には使わない */
export const CSV_TOTAL_LABELS = Object.freeze(["合計", "total", "全体"]);
const isTotalLabel = (v) => CSV_TOTAL_LABELS.includes(String(v).toLowerCase());

/**
 * CSV（ヘッダー付き、カンマ区切り、引用符なし）を読む。
 * - 任意の `date` 列（YYYY-MM-DD・日本時間）。空欄の行は期間の合計として扱う（D-017。既存の形式もそのまま読める）
 * - utm_content が「合計」「total」の行は全広告の合計行（広告別の集計には使わない）
 */
export function parseAdMetricsCsv(text) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  if (lines.length === 0) return [];
  const header = lines[0].split(",").map((h) => h.trim());
  const required = ["utm_content", "spend_jpy", "impressions", "clicks"];
  for (const r of required) if (!header.includes(r)) throw new Error(`CSV に列 ${r} がありません`);
  const hasDate = header.includes("date");
  return lines.slice(1).map((line) => {
    const cells = line.split(",").map((c) => c.trim());
    const row = Object.fromEntries(header.map((h, i) => [h, cells[i] ?? ""]));
    const num = (v) => (v === "" || v === undefined ? null : Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : NaN);
    const parsed = { utm_content: row.utm_content, spend: num(row.spend_jpy), impressions: num(row.impressions), clicks: num(row.clicks) };
    for (const k of ["spend", "impressions", "clicks"]) {
      if (Number.isNaN(parsed[k])) throw new Error(`CSV の ${row.utm_content} の ${k} が数値ではありません`);
    }
    if (hasDate) {
      const d = row.date;
      if (d !== "" && !isValidDate(d)) throw new Error(`CSV の ${row.utm_content} の date が YYYY-MM-DD ではありません`);
      parsed.date = d === "" ? null : d;
    }
    if (isTotalLabel(row.utm_content)) parsed.total = true;
    return parsed;
  });
}

function isValidDate(d) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const t = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
}

/** 値の合計。1 つでも未取得（null）があれば未取得 */
const sumKnown = (vals) => (vals.length === 0 || vals.some((v) => v === null || v === undefined) ? null : vals.reduce((a, b) => a + b, 0));
const METRIC_KEYS = ["spend", "impressions", "clicks"];
const sumMetrics = (list) => Object.fromEntries(METRIC_KEYS.map((k) => [k, sumKnown(list.map((r) => r[k]))]));

/**
 * CSV の行を、広告別の期間合計・日別の合計（広告 A・B）・CSV の合計行に分ける。
 * 行がないことを 0 とみなさない（配信がなかった日も 0 を入力する。Codex 指摘 PR #76）。
 * - 広告別: date が空の行があればそれを使う。なければ日別の行を合計する。CSV に出てくる日のうち 1 日でも
 *   その広告の行がない、または空欄があれば、期間の合計は未取得
 * - 日別: 広告 A・B の両方の行があれば合計する。どちらかがなければ、その日の合計行を使う。合計行もなければ未取得
 * - 同じ広告・同じ日の行が 2 つあればエラー（二重入力を足し合わせない）
 */
export function aggregateAdMetrics(parsed) {
  const seen = new Set();
  for (const r of parsed) {
    const key = `${r.total ? "(total)" : r.utm_content}|${r.date ?? ""}`;
    if (seen.has(key)) throw new Error(`CSV に同じ広告・同じ日の行が 2 つあります（${r.utm_content} ${r.date ?? "期間の合計"}）`);
    seen.add(key);
  }
  const dates = [...new Set(parsed.map((r) => r.date).filter(Boolean))].sort();
  const ads = parsed.filter((r) => !r.total);
  const perAd = [...new Set(ads.map((r) => r.utm_content))].sort().map((id) => {
    const own = ads.filter((r) => r.utm_content === id);
    const undated = own.find((r) => !r.date);
    if (undated) return { utm_content: id, ...sumMetrics([undated]) };
    const covered = dates.every((d) => own.some((r) => r.date === d));
    return { utm_content: id, ...(covered ? sumMetrics(own) : sumMetrics([])) };
  });
  const daily = dates.map((date) => {
    const adRows = AD_IDS.map((id) => ads.find((r) => r.date === date && r.utm_content === id));
    const totalRow = parsed.find((r) => r.total && r.date === date);
    const source = adRows.every(Boolean) ? adRows : totalRow ? [totalRow] : [];
    return { date, ...sumMetrics(source) };
  });
  const csvTotalRow = parsed.find((r) => r.total && !r.date);
  return { perAd, daily, csvTotal: csvTotalRow ? sumMetrics([csvTotalRow]) : null };
}

const ratio = (n, d) => (n === null || d === null || d === undefined || d === 0 ? null : n / d);
const pct = (v) => (v === null ? NA : `${(v * 100).toFixed(1)}%`);
const yen = (v) => (v === null ? NA : `${Math.round(v).toLocaleString("ja-JP")}円`);
const int = (v) => (v === null || v === undefined ? NA : String(v));

/**
 * 割合を計算できる入力かを調べる。計算できなければ理由を返す（できれば null）。
 * 確認数が訪問数を上回ることがある（LP の計測がブロックされた、同じタブから複数のアドレスで登録した等）ため、
 * その場合は区間を算出しない（Codex 指摘 PR #33）。
 */
export function rateProblem(successes, n) {
  if (n === null || n === undefined || successes === null || successes === undefined) return "データ不足";
  if (!Number.isFinite(n) || !Number.isFinite(successes) || n < 0 || successes < 0) return "値が不正";
  if (n === 0) return "データ不足";
  if (successes > n) return "確認数が LP 訪問数を上回るため算出不可（計測漏れ・同じタブでの複数登録の可能性）";
  return null;
}

/** 割合の 95% 信頼区間（Wilson 法）。計算できない入力（n=0、確認数 > 訪問数、非有限値など）は null */
export function wilsonInterval(successes, n, z = 1.96) {
  if (rateProblem(successes, n)) return null;
  const p = successes / n;
  const denom = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return [Math.max(0, center - half), Math.min(1, center + half)];
}

/**
 * 2 つの広告の登録率を比べる。信頼区間が重なる・データ不足なら「優劣不明」。
 * 統計的検定の代わりではなく、少数サンプルで差を断定しないための目安。
 */
export function compareRates(a, b) {
  const pa = rateProblem(a.signups_confirmed, a.lp_sessions);
  const pb = rateProblem(b.signups_confirmed, b.lp_sessions);
  if (pa || pb) {
    const reasons = [pa && `${a.utm_content}: ${pa}`, pb && `${b.utm_content}: ${pb}`].filter(Boolean).join("／");
    return `比較できません（${reasons}）`;
  }
  const ia = wilsonInterval(a.signups_confirmed, a.lp_sessions);
  const ib = wilsonInterval(b.signups_confirmed, b.lp_sessions);
  if (ia[0] > ib[1]) return `${a.utm_content} が高い傾向（区間が重ならない。ただし少額テストのため確定ではない）`;
  if (ib[0] > ia[1]) return `${b.utm_content} が高い傾向（区間が重ならない。ただし少額テストのため確定ではない）`;
  return "優劣不明（信頼区間が重なる）";
}

/** 広告（utm_content）ごとの指標を計算する */
export function computeRows({ funnel, summary, adMetrics, stages = null }) {
  const keys = new Set([...funnel.map((f) => f.utm_content), ...summary.map((x) => x.utm_content), ...adMetrics.map((a) => a.utm_content)]);
  return [...keys].sort().map((key) => {
    const f = funnel.find((x) => x.utm_content === key);
    // signup_summary_by_creative は utm_source・utm_campaign・utm_content ごとの行なので、utm_content ごとに合計する
    const sRows = summary.filter((x) => x.utm_content === key);
    const sumOf = (k) => (sRows.length === 0 ? null : sRows.reduce((acc, x) => acc + Number(x[k] ?? 0), 0));
    const a = adMetrics.find((x) => x.utm_content === key);
    // 段階別（50% スクロール・ボタン押下・入力開始）の期間の件数。イベントから直接数える（main を参照）
    // stages を渡さないとき（取得していない）は未取得。渡したときに行がない広告は、そのイベントが 0 件
    const st = stages?.find((x) => x.utm_content === key);
    const stageOf = (k) => (stages === null ? null : st ? Number(st[k] ?? 0) : 0);
    const spend = a ? a.spend : null;
    const impressions = a ? a.impressions : null;
    const clicks = a ? a.clicks : null;
    const lp = f ? Number(f.lp_sessions) : null;
    const confirmed = f ? Number(f.signups_confirmed) : null;
    return {
      utm_content: key,
      spend,
      impressions,
      clicks,
      ctr: ratio(clicks, impressions),
      cpc: ratio(spend, clicks),
      lp_sessions: lp,
      scroll_50_sessions: stageOf("scroll_50_sessions"),
      cta_click_sessions: stageOf("cta_click_sessions"),
      form_start_sessions: stageOf("form_start_sessions"),
      engaged_sessions: stageOf("engaged_sessions"),
      form_view_sessions: f ? Number(f.form_view_sessions) : null,
      form_submit_sessions: f ? Number(f.form_submit_sessions) : null,
      signups_created: f ? Number(f.signups_created) : null,
      signups_confirmed: confirmed,
      // DB に今ある確認済みの登録（削除された登録・解除後に再登録して未確認の登録は含まない）
      signups_confirmed_db: sumOf("signups_confirmed"),
      signups_confirmed_active: sumOf("signups_confirmed_active"),
      registration_rate: rateProblem(confirmed, lp) ? null : ratio(confirmed, lp),
      registration_rate_ci: wilsonInterval(confirmed, lp),
      cost_per_confirmed: ratio(spend, confirmed),
    };
  });
}

/** 任意アンケートの選択肢ごとの件数（任意回答者のみ） */
// 件数の入れ物はプロトタイプを持たないオブジェクトにする。保存済みの回答に `__proto__`・`constructor` などが
// 混ざっても、継承プロパティと衝突して件数が壊れないようにする（入力側の検査に加えた多重の防御。Codex 指摘 PR #31）
export function aggregateSurvey(rows) {
  const counts = Object.create(null);
  for (const r of rows) {
    const a = r.survey ?? {};
    for (const [k, v] of Object.entries(a)) {
      if (k === "free_text") continue;
      for (const val of Array.isArray(v) ? v : [v]) {
        if (typeof val !== "string") continue;
        counts[k] ??= Object.create(null);
        counts[k][val] = (counts[k][val] ?? 0) + 1;
      }
    }
  }
  return { respondents: rows.length, counts, freeTexts: rows.map((r) => r.survey?.free_text).filter(Boolean) };
}

/** 指定した選択肢の割合（分母は有効回答者）。rows は { survey } の配列 */
function rateOf(rows, key, { options, hits, excluded }) {
  let answered = 0;
  let valid = 0;
  let count = 0;
  for (const r of rows) {
    const v = r.survey?.[key];
    if (typeof v !== "string" || !options.includes(v)) continue;
    answered++;
    if (excluded.includes(v)) continue;
    valid++;
    if (hits.includes(v)) count++;
  }
  return { answered, unanswered: rows.length - answered, valid, hits: count, rate: valid === 0 ? null : count / valid, ci: wilsonInterval(count, valid) };
}

/**
 * 判定ルールに使うアンケートの指標（D-013 の 7）。
 * - 課題該当率: 「ほぼ毎日」「週に数回」÷（回答した人 −「答えたくない」）
 * - 写真許容率: 「受け入れられる」「条件によっては」÷ 回答した人（「わからない」は分母に残す）
 * 選択肢の定義にない値は数えない（未回答と同じ扱い）
 */
export function surveyStats(rows) {
  const R = SURVEY_RULES;
  const problem = rateOf(rows, "procrastination", { options: R.problemOptions, hits: R.problemHits, excluded: R.problemExcluded });
  const photo = rateOf(rows, "photo_acceptance", { options: R.photoOptions, hits: R.photoHits, excluded: R.photoExcluded });
  const photoYesOnly = rateOf(rows, "photo_acceptance", { options: R.photoOptions, hits: ["yes"], excluded: R.photoExcluded });
  return { respondents: rows.length, problem, photo, photoYesOnly };
}

const sumOrZero = (rows, k) => rows.reduce((acc, r) => acc + (r[k] ?? 0), 0);

/** DB に残る確認済み登録が、初回確認のイベント数を上回る広告（計測の食い違い。通常は起きない） */
export function confirmationMismatch(rows) {
  return rows.filter((r) => (r.signups_confirmed_db ?? 0) > (r.signups_confirmed ?? 0)).map((r) => r.utm_content);
}

/**
 * 暫定判定ルール（D-013）との照合と、判定の候補（下書き）。決めるのは所有者。
 * - 確認済み登録人数: 初回確認のイベント数（テスト除外。解除済み・削除済みも含む。D-013 の 9）
 * - 登録単価: 広告 A・B の広告費の合計 ÷ 広告 A・B 経由の確認済み登録
 * - LP 登録率: 確認済み登録 ÷ LP 訪問（参考指標）
 */
export function evaluateGate0({ rows, stats, criteria = GATE0_CRITERIA }) {
  const adRows = AD_IDS.map((id) => rows.find((r) => r.utm_content === id));
  const spendMissing = adRows.some((r) => !r || r.spend === null);
  const spend = spendMissing ? null : adRows.reduce((acc, r) => acc + r.spend, 0);
  const adConfirmed = sumOrZero(adRows.filter(Boolean), "signups_confirmed");
  const confirmed = sumOrZero(rows, "signups_confirmed");
  const lp = sumOrZero(rows, "lp_sessions");
  const lpProblem = rateProblem(confirmed, lp);
  const cost = spend === null || adConfirmed === 0 ? null : spend / adConfirmed;

  const checks = [];
  const add = (label, target, value, status, required = true) => checks.push({ label, target, value, status, required });
  add("確認済み登録人数", `${criteria.minConfirmed}人以上`, `${confirmed}人`, confirmed >= criteria.minConfirmed ? "達成" : "未達");
  if (spendMissing) add("確認済み登録単価", `${criteria.maxCostPerConfirmedJpy}円以下`, NA, "判定不可（広告費が未取得）");
  else if (adConfirmed === 0) add("確認済み登録単価", `${criteria.maxCostPerConfirmedJpy}円以下`, `広告費 ${yen(spend)}・確認済み 0人`, spend > 0 ? "未達" : "判定不可（広告費 0円）");
  else add("確認済み登録単価", `${criteria.maxCostPerConfirmedJpy}円以下`, yen(cost), cost <= criteria.maxCostPerConfirmedJpy ? "達成" : "未達");
  add(
    "LP 登録率（参考指標）",
    `${pct(criteria.referenceLpRate)}以上`,
    lpProblem ? NA : pct(confirmed / lp),
    lpProblem ? `判定不可（${lpProblem}）` : confirmed / lp >= criteria.referenceLpRate ? "達成" : "未達",
    false,
  );
  const validMin = Math.min(stats.problem.valid, stats.photo.valid);
  add("アンケート有効回答", `各質問 ${criteria.minValidResponses}人以上`, `課題 ${stats.problem.valid}人・写真 ${stats.photo.valid}人`, validMin >= criteria.minValidResponses ? "達成" : "未達");
  const rateCheck = (label, st, min) => {
    if (st.valid < criteria.minValidResponses) add(label, `${pct(min)}以上`, st.rate === null ? NA : pct(st.rate), "判定不可（有効回答が不足）");
    else add(label, `${pct(min)}以上`, `${pct(st.rate)}（${st.hits}/${st.valid}）`, st.rate >= min ? "達成" : "未達");
  };
  rateCheck("課題該当率", stats.problem, criteria.minProblemRate);
  rateCheck("写真 2 回撮影の許容率", stats.photo, criteria.minPhotoAcceptRate);
  add("登録機能と計測に重大な不具合がない", "不具合なし", "—", "所有者が確認");

  const hold = [];
  if (rows.some((row) => ADS_V2.some((ad) => ad.id === row.utm_content))) {
    for (const check of checks) check.status = "参考値（判定保留）";
    hold.push("特典広告 v2 のデータを含むため、集計方針の確定が必要");
  }
  // 必須の指標が判定不可なら合格・要改善の候補にしない（所有者が確認する項目は除く。Codex 指摘 PR #44）。
  // 有効回答の不足は下の専用の理由で示す
  for (const c of checks) {
    if (c.required && c.status.startsWith("判定不可") && !c.status.includes("有効回答が不足")) hold.push(`${c.label}が${c.status}`);
  }
  if (validMin < criteria.minValidResponses) hold.push(`アンケートの有効回答が ${criteria.minValidResponses}人未満`);
  if (lpProblem) hold.push(`LP 訪問の計測が不十分（${lpProblem}）`);
  const mismatch = confirmationMismatch(rows);
  if (mismatch.length) hold.push(`確認済み登録の記録が食い違う（${mismatch.join("・")}）`);
  const unmet = checks.filter((c) => c.required && c.status === "未達").map((c) => c.label);
  let candidate;
  if (hold.length) candidate = `判断保留の候補（${hold.join("・")}）`;
  else if (unmet.length) candidate = `要改善の候補（未達: ${unmet.join("・")}）`;
  else candidate = "合格の候補（登録機能と計測に重大な不具合がないことを所有者が確認した場合に限る）";
  return { checks, candidate, totals: { spend, adConfirmed, confirmed, lp, cost } };
}

/**
 * 割合（分子 ÷ 分母）と、算出できない理由。分子が分母を上回る（単位や数え方が違う、計測漏れなど）ときは算出しない
 * @returns {{ rate: number | null, problem: string | null }}
 */
export function safeRate(n, d, overLabel = "分子が分母を上回る") {
  if (n === null || n === undefined || d === null || d === undefined) return { rate: null, problem: NA };
  if (!Number.isFinite(n) || !Number.isFinite(d) || n < 0 || d < 0) return { rate: null, problem: "値が不正" };
  if (d === 0) return { rate: null, problem: NA };
  if (n > d) return { rate: null, problem: `算出不可（${overLabel}）` };
  return { rate: n / d, problem: null };
}

/** 段階別の表の段階（D-017 の 3。分母はすべて LP ビュー） */
export const FUNNEL_STAGES = Object.freeze([
  { key: "lp_sessions", label: "LP ビュー", unit: "セッション" },
  { key: "scroll_50_sessions", label: "50% スクロール", unit: "セッション" },
  { key: "engaged_sessions", label: "ボタン押下・入力開始", unit: "セッション" },
  { key: "form_submit_sessions", label: "フォーム送信", unit: "セッション" },
  { key: "signups_created", label: "仮登録", unit: "登録" },
  { key: "signups_confirmed", label: "確認済み登録", unit: "登録" },
]);

/** 段階の件数と、LP ビューに対する通過率（件数が LP ビューを超えるときは「算出不可」） */
export function stageCell(count, lp) {
  if (count === null || count === undefined) return NA;
  const r = safeRate(count, lp, "LP ビューを上回る");
  return `${count}（${r.problem === null ? pct(r.rate) : r.problem.startsWith("算出不可") ? "算出不可" : r.problem}）`;
}

const sumAds = (rows, k) => {
  const list = AD_IDS.map((id) => rows.find((r) => r.utm_content === id));
  return list.reduce((acc, r) => acc + (r?.[k] ?? 0), 0);
};
const sumAdsKnown = (rows, k) => sumKnown(AD_IDS.map((id) => rows.find((r) => r.utm_content === id)?.[k] ?? null));

/**
 * 7 日間テストの判断指標（D-017 の 4）。広告 A・B（1 広告セット）の合計で見る。最終基準（D-013）の判定には使わない。
 * 基準が null の指標は観察のみ。返すのは照合表と「判断の候補」の下書きで、判断は所有者が行う
 */
export function evaluate7Day({ rows, criteria = SEVEN_DAY_CRITERIA }) {
  const spend = sumAdsKnown(rows, "spend");
  const clicks = sumAdsKnown(rows, "clicks");
  const lp = sumAds(rows, "lp_sessions");
  const scroll = sumAds(rows, "scroll_50_sessions");
  const engaged = sumAds(rows, "engaged_sessions");
  const stagesMissing = AD_IDS.every((id) => (rows.find((r) => r.utm_content === id)?.scroll_50_sessions ?? null) === null);
  const created = sumAds(rows, "signups_created");
  const confirmed = sumAds(rows, "signups_confirmed");

  const checks = [];
  const add = (area, label, definition, value, target, status) => checks.push({ area, label, definition, value, target, status });
  const observe = (area, label, definition, n, d, min, overLabel) => {
    const r = safeRate(n, d, overLabel);
    const value = r.problem === null ? `${pct(r.rate)}（${n}/${d}）` : r.problem;
    const status = r.problem !== null ? "判断できない" : min === null ? "観察のみ（基準未設定）" : r.rate >= min ? "目安以上" : "目安未満";
    add(area, label, definition, value, min === null ? "基準未設定" : `${pct(min)}以上`, status);
  };

  // 入口の反応
  const cpc = spend === null || clicks === null || clicks === 0 ? null : spend / clicks;
  add(
    "入口の反応",
    "実測 CPC",
    "広告費 ÷ Meta のクリック",
    cpc === null ? NA : yen(cpc),
    `${yen(criteria.strongCpcMaxJpy)}以下で「引きが強い」目安`,
    cpc === null ? "判断できない（広告費・クリックが未取得、またはクリック 0）" : cpc <= criteria.strongCpcMaxJpy ? "目安を満たす（引きが強い候補）" : "目安に届かない",
  );
  observe("入口の反応", "LP 到達率", "自前の LP ビュー ÷ Meta のクリック", lp, clicks, criteria.lpArrivalMinRate, "LP ビューがクリックを上回る。数え方の違いの可能性");
  // 関心の深さ
  observe("関心の深さ", "50% スクロール率", "50% スクロール ÷ LP ビュー", stagesMissing ? null : scroll, lp, criteria.scroll50MinRate, "LP ビューを上回る");
  observe("関心の深さ", "ボタン押下・入力開始の率", "（ボタン押下または入力開始）÷ LP ビュー", stagesMissing ? null : engaged, lp, criteria.engagedMinRate, "LP ビューを上回る");
  observe("関心の深さ", "仮登録率", "仮登録 ÷ LP ビュー", created, lp, criteria.signupMinRate, "LP ビューを上回る");
  // 導線の健全性
  const conf = safeRate(confirmed, created, "確認済みが仮登録を上回る");
  add(
    "導線の健全性",
    "メール確認率（累計）",
    "確認済み登録 ÷ 仮登録",
    conf.problem === null ? `${pct(conf.rate)}（${confirmed}/${created}）` : conf.problem,
    `${pct(criteria.confirmSuspectBelowRate)}未満で不達・案内不備の疑い`,
    conf.problem !== null ? "判断できない" : conf.rate < criteria.confirmSuspectBelowRate ? "要確認（メール不達・案内不備の疑い）" : "疑いの目安に当たらない",
  );

  const hold = [];
  if (lp < criteria.minLpViews) hold.push(`広告 A・B の LP ビューが ${lp}（下限 ${criteria.minLpViews}・仮）未満`);
  const findings = checks
    .filter((c) => c.status.startsWith("目安を満たす") || c.status.startsWith("目安に届かない") || c.status.startsWith("要確認") || c.status === "目安未満" || c.status === "目安以上")
    .map((c) => `${c.area}: ${c.label}が${c.status}`);
  const candidate = hold.length
    ? `判断保留の候補（${hold.join("・")}）`
    : findings.length
      ? `所見の候補（${findings.join("／")}）`
      : "所見の候補なし（数値の基準がある指標を判断できない）";
  return { checks, candidate, totals: { spend, clicks, lp, created, confirmed } };
}

/**
 * 広告 A/B の比較。各広告のクリックが少ない（または未取得）ときは比較しない（D-017）。
 * 比べるときも、区間が重ならない場合に「傾向」と書くだけで、優劣は断定しない
 */
export function compareAds(a, b, criteria = SEVEN_DAY_CRITERIA) {
  const min = criteria.minClicksPerAdToCompare;
  const few = [a, b].filter((r) => r.clicks === null || r.clicks === undefined || r.clicks < min).map((r) => r.utm_content);
  if (few.length) return `比較できません（クリックが ${min}（仮）未満、または未取得: ${few.join("・")}）`;
  return compareRates(a, b);
}

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];
/** YYYY-MM-DD の曜日（日本語 1 文字） */
export function weekdayJa(date) {
  return WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
}

const DAILY_KEYS = ["lp_sessions", "scroll_50_sessions", "engaged_sessions", "form_submit_sessions", "signups_created", "signups_confirmed", "surveys_answered"];

/**
 * 日別の件数（広告 A・B の合計）と累計。dbDaily は waitlist.funnel_by_creative_daily の行、adDaily は CSV の日別の合計。
 * 1 マスの割合は出さない（少数のため。EXPERIMENT_PLAN.md 4.2）
 */
export function computeDaily({ dbDaily = [], adDaily = [] }) {
  const ads = dbDaily.filter((r) => AD_IDS.includes(r.utm_content));
  const days = [...new Set([...ads.map((r) => String(r.day)), ...adDaily.map((r) => r.date)])].sort();
  const cum = { lp_sessions: 0, signups_created: 0, signups_confirmed: 0 };
  return days.map((day) => {
    const list = ads.filter((r) => String(r.day) === day);
    const counts = Object.fromEntries(DAILY_KEYS.map((k) => [k, list.reduce((acc, r) => acc + Number(r[k] ?? 0), 0)]));
    for (const k of Object.keys(cum)) cum[k] += counts[k];
    const ad = adDaily.find((r) => r.date === day);
    return {
      day,
      weekday: weekdayJa(day),
      spend: ad ? ad.spend : null,
      clicks: ad ? ad.clicks : null,
      ...counts,
      cum_lp_sessions: cum.lp_sessions,
      cum_signups_created: cum.signups_created,
      cum_signups_confirmed: cum.signups_confirmed,
    };
  });
}

function renderSurveyRates(label, st) {
  return `- ${label}: ${st.rate === null ? NA : pct(st.rate)}（${st.hits}/${st.valid}人${st.ci ? `、95% 区間 ${pct(st.ci[0])}〜${pct(st.ci[1])}` : ""}）。この質問の未回答 ${st.unanswered}人`;
}

export function renderReport({ rows, survey, generatedAt, surveyRows = [], testSignups = null, daily = [], csvTotal = null, bySource = null }) {
  const total = (k) => {
    const vals = rows.map((r) => r[k]);
    return vals.some((v) => v === null) ? null : vals.reduce((x, y) => x + y, 0);
  };
  const lines = [
    `# Gate 0 需要検証レポート`,
    "",
    `生成日時: ${generatedAt}`,
    "",
    "> 少額の広告テストによる結果です。統計的に十分な市場調査ではありません。登録人数だけで市場需要が確定したとは判断できません。",
    "> 「未取得」は、データが入力・計測されていない項目です（推測で埋めていません）。テスト登録・テスト流入は除外しています。",
    "",
    "## 広告別の指標",
    "",
    "| 広告（utm_content） | 広告費 | 表示回数 | クリック | CTR | CPC | LP訪問（セッション） | フォーム表示 | フォーム送信 | 登録 | 確認済み登録 | 登録率（確認済み/LP訪問） | 確認済み登録単価 |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|",
    ...rows.map(
      (r) =>
        `| ${r.utm_content} | ${yen(r.spend)} | ${int(r.impressions)} | ${int(r.clicks)} | ${pct(r.ctr)} | ${yen(r.cpc)} | ${int(r.lp_sessions)} | ${int(r.form_view_sessions)} | ${int(r.form_submit_sessions)} | ${int(r.signups_created)} | ${int(r.signups_confirmed)} | ${pct(r.registration_rate)} | ${yen(r.cost_per_confirmed)} |`,
    ),
    "",
    "### 登録率の幅（95% 信頼区間・Wilson 法）",
    "",
    ...rows.map((r) => {
      const problem = rateProblem(r.signups_confirmed, r.lp_sessions);
      if (problem) return `- ${r.utm_content}: ${problem === "データ不足" ? NA : problem}`;
      return `- ${r.utm_content}: ${pct(r.registration_rate_ci[0])}〜${pct(r.registration_rate_ci[1])}（LP訪問 ${r.lp_sessions}）`;
    }),
    "",
    `- 広告 A / B の比較: ${(() => {
      const a = rows.find((r) => r.utm_content === "ad_a_v1");
      const b = rows.find((r) => r.utm_content === "ad_b_v1");
      return a && b ? compareAds(a, b) : "データ不足（比較できません）";
    })()}。少額テストのため統計的に十分ではなく、優劣は断定しない`,
    "",
    `- 総広告費: ${yen(total("spend"))}`,
    `- 確認済み登録（合計）: ${int(total("signups_confirmed"))}`,
    ...(csvTotal ? [`- CSV の合計行（照合用）: 広告費 ${yen(csvTotal.spend)}・表示回数 ${int(csvTotal.impressions)}・クリック ${int(csvTotal.clicks)}`] : []),
    "",
    ...renderByLp(rows),
    ...renderBySource(bySource),
    ...renderStages(rows),
    ...renderDaily(daily),
    ...render7Day(rows),
    ...renderBreakdown(rows, surveyRows, testSignups),
    ...renderEvaluation(rows, surveyRows),
    "## 任意アンケート",
    "",
    `回答者: ${survey.respondents}人（確認済み登録者のうち任意で回答した人のみ。登録者全体の意見ではありません）`,
    "",
    ...Object.entries(survey.counts).flatMap(([q, opts]) => [
      `### ${q}`,
      "",
      ...Object.entries(opts)
        .sort((a, b) => b[1] - a[1])
        .map(([opt, n]) => `- ${opt}: ${n}`),
      "",
    ]),
    `自由回答: ${survey.freeTexts.length}件（本文はレポートに載せず、DB 上で確認する。個人情報が含まれていないか確認してから共有する）`,
    "",
    "## 計測上の制約",
    "",
    "- LP 訪問・フォーム表示はブラウザのタブ単位の識別子で重複を除外しており、同じ人が別のタブ・端末で訪れると別に数える",
    "- 計測の送信がブロックされる環境（一部の広告ブロッカー等）では LP 訪問が少なく数えられる。登録・確認はサーバー側で記録するため影響を受けない",
    "- 広告費・表示回数・クリックは Meta 広告マネージャーの値を手入力したもの",
    "- 広告間の差が小さい場合は、優劣不明として扱う。各広告のクリックが少ないときは比較しない",
    "- 50% スクロール・ボタン押下・入力開始は G0-14（Issue #59）で追加した計測。追加より前の流入では記録されていない",
    "",
  ];
  return lines.join("\n");
}

/** utm_content の末尾の目印（src/lib/waitlist/attribution.ts の LP_TAGS）から、/yado2 の記録かを調べる */
export const isYado2 = (utmContent) => utmContent === "yado2" || utmContent.endsWith(".yado2");

/** LP 別の内訳。/yado2 とほかの LP は登録の条件が違うため、登録率を混ぜて読まない（D-233-1） */
function renderByLp(rows) {
  const line = (label, list) => {
    const lp = sumKnown(list.map((r) => r.lp_sessions)) ?? (list.length === 0 ? 0 : null);
    const confirmed = sumKnown(list.map((r) => r.signups_confirmed)) ?? (list.length === 0 ? 0 : null);
    const rate = rateProblem(confirmed, lp) ? NA : pct(confirmed / lp);
    return `| ${label} | ${int(lp)} | ${int(confirmed)} | ${rate} |`;
  };
  return [
    "## LP 別の内訳（D-233-1）",
    "",
    "| LP | LP訪問（セッション） | 確認済み登録 | 登録率（確認済み/LP訪問） |",
    "|---|---|---|---|",
    line("/yado2", rows.filter((r) => isYado2(r.utm_content))),
    line("/yado2 以外", rows.filter((r) => !isYado2(r.utm_content))),
    "",
    "- `/yado2` には人数のおまけと登録者数の表示があり、登録の条件が違う。ほかの集計の「合計」は全 LP の合計なので、LP の登録率はこの表で分けて読む",
    "",
  ];
}

/** 媒体・配信面・LP 別の内訳（Issue #282）。bySource は waitlist.funnel_by_source の行。ビューがない DB では null */
function renderBySource(bySource) {
  const title = ["## 媒体・配信面・LP 別の内訳（Issue #282）", ""];
  if (bySource === null) return [...title, `媒体・配信面・LP 別のデータ: ${NA}（集計ビュー waitlist.funnel_by_source が DB にない）`, ""];
  const keys = ["lp", "utm_source", "utm_campaign", "utm_content", "utm_term"];
  const counts = ["lp_sessions", "form_view_sessions", "form_submit_sessions", "signups_created", "signups_confirmed"];
  const sorted = [...bySource].sort((a, b) => {
    const k = keys.find((x) => a[x] !== b[x]);
    return k ? (a[k] < b[k] ? -1 : 1) : 0;
  });
  return [
    ...title,
    "| LP | 媒体（utm_source） | キャンペーン | 広告（utm_content） | 配信面（utm_term） | LP訪問（セッション） | フォーム表示 | フォーム送信 | 登録 | 確認済み登録 |",
    "|---|---|---|---|---|---|---|---|---|---|",
    ...(sorted.length ? sorted.map((r) => `| ${[...keys.map((k) => r[k]), ...counts.map((k) => Number(r[k]))].join(" | ")} |`) : ["| （記録なし） | — | — | — | — | 0 | 0 | 0 | 0 | 0 |"]),
    "",
    "- 判定には使わない。1 行の件数が少ないため割合は出さず、媒体・配信面・LP の優劣は断定しない",
    "- LP は home が `/`、yado が `/yado`、yado2 が `/yado2`。「(none)」は値がない記録（配信面・LP の記録を始める前、UTM なし、置き換わらなかった動的パラメータなど）",
    "- 旧 URL の広告は媒体が `instagram`（固定の値）、新しい URL の広告は `ig`・`fb` などになる。同じ Instagram でも別の行に出る",
    "- 同じタブが複数の組で記録されると、それぞれの行で数える。行の合計は広告別の表と一致しないことがある",
    "",
  ];
}

/** 段階別の件数と通過率（広告別。分母は LP ビュー） */
function renderStages(rows) {
  return [
    "## 段階別の件数と通過率（D-017）",
    "",
    "括弧内は LP ビューに対する割合。件数が LP ビューを上回るときは「算出不可」。",
    "",
    `| 広告（utm_content） | ${FUNNEL_STAGES.map((s) => `${s.label}（${s.unit}）`).join(" | ")} |`,
    `|---|${FUNNEL_STAGES.map(() => "---").join("|")}|`,
    ...rows.map((r) => `| ${r.utm_content} | ${FUNNEL_STAGES.map((s) => (s.key === "lp_sessions" ? int(r.lp_sessions) : stageCell(r[s.key], r.lp_sessions))).join(" | ")} |`),
    "",
    "- セッションはブラウザのタブ単位、登録はメールアドレス単位で、単位が違う。仮登録・確認済み登録の割合は目安として読む",
    "- 「ボタン押下・入力開始」は、ヒーローの登録ボタンを押したか、メール欄に入力を始めたセッション（同じセッションは 1 回）",
    "",
  ];
}

/** 日別の件数（曜日つき）と累計 */
function renderDaily(daily) {
  if (daily.length === 0) return ["## 日別の件数（広告 A・B の合計）", "", `日別のデータ: ${NA}`, ""];
  return [
    "## 日別の件数（広告 A・B の合計）",
    "",
    "| 日付（日本時間） | 広告費 | クリック | LP ビュー | 50% スクロール | ボタン押下・入力開始 | フォーム送信 | 仮登録 | 確認 | アンケート回答 | 累計 LP ビュー | 累計 仮登録 | 累計 確認 |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|",
    ...daily.map(
      (d) =>
        `| ${d.day}（${d.weekday}） | ${yen(d.spend)} | ${int(d.clicks)} | ${d.lp_sessions} | ${d.scroll_50_sessions} | ${d.engaged_sessions} | ${d.form_submit_sessions} | ${d.signups_created} | ${d.signups_confirmed} | ${d.surveys_answered} | ${d.cum_lp_sessions} | ${d.cum_signups_created} | ${d.cum_signups_confirmed} |`,
    ),
    "",
    "- 少数のため、1 マスの割合は出さない。件数と累計で見る",
    "- 確認は「その日に確認された数」で、その日に仮登録した人の確認率ではない（確認は翌日以降になることがある）。確認率は期間の累計で見る",
    "- セッションは日ごとに重複を除くため、日をまたいだ同じタブは各日に数える。日別の合計は期間の値と一致しないことがある",
    "- 広告費・クリックは CSV の日別の行（`date` 列）から。日別の行がなければ未取得",
    "",
  ];
}

/** 7 日間テストの判断指標（D-017） */
function render7Day(rows) {
  const ev = evaluate7Day({ rows });
  return [
    "## 7 日間テストの判断指標（DECISIONS.md D-017）",
    "",
    "> 最終基準（D-013）とは別枠の目安です。合否には使いません。数値の基準があるのは実測 CPC とメール確認率だけで、ほかは観察のみです。判断は所有者が行います。",
    "",
    "| 観点 | 指標 | 定義 | 実測 | 目安 | 照合 |",
    "|---|---|---|---|---|---|",
    ...ev.checks.map((c) => `| ${c.area} | ${c.label} | ${c.definition} | ${c.value} | ${c.target} | ${c.status} |`),
    "",
    `- 判断の候補（下書き）: **${ev.candidate}**`,
    `- LP ビューの下限: ${SEVEN_DAY_CRITERIA.minLpViews}（仮）。広告 A・B（1 広告セット）の合計で見る`,
    "",
  ];
}

/** 登録人数の内訳（テスト・重複・解除済みを分ける） */
function renderBreakdown(rows, surveyRows, testSignups) {
  const confirmed = sumOrZero(rows, "signups_confirmed");
  // 集計ビューは DB に行がある utm_content だけを返すため、行がない（null）は 0 人と同じ
  const inDb = sumOrZero(rows, "signups_confirmed_db");
  const active = sumOrZero(rows, "signups_confirmed_active");
  const mismatch = confirmationMismatch(rows);
  const removed = mismatch.length
    ? `算出不可（DB の確認済み登録が確認イベントより多い: ${mismatch.join("・")}。計測の不整合のため確認が必要）`
    : `${confirmed - inDb}人`;
  return [
    "## 登録人数の内訳",
    "",
    `- 確認済み登録（初回の確認。テスト除外）: ${confirmed}人`,
    `  - うち現在も登録中: ${active}人`,
    `  - うち配信停止（解除済み）: ${inDb - active}人`,
    `  - うち削除済み、または解除後に再登録して未確認: ${removed}`,
    `- テスト登録（集計から除外）: ${testSignups === null ? NA : `${testSignups}件`}`,
    "- 重複: メールアドレスは DB で一意のため、同じアドレスでの再送信は 1 人として数える。ただし、データを削除した後に同じアドレスで再登録した場合は 2 回数えられる",
    `- アンケート未回答（DB に残る確認済み登録のうち）: ${Math.max(0, inDb - surveyRows.length)}人`,
    "",
  ];
}

/** 暫定判定ルールとの照合（広告 A・B 別のアンケートを含む） */
function renderEvaluation(rows, surveyRows) {
  const stats = surveyStats(surveyRows);
  const ev = evaluateGate0({ rows, stats });
  const byAd = [...AD_IDS, "(その他)"].map((id) => {
    const list = surveyRows.filter((r) => (id === "(その他)" ? !AD_IDS.includes(r.utm_content) : r.utm_content === id));
    return [id, surveyStats(list)];
  });
  return [
    "## 暫定判定ルールとの照合（DECISIONS.md D-013）",
    "",
    "> 今回の実験のための仮の基準との照合です。市場の標準値や収益性を保証するものではありません。判定は所有者が行い、AI だけで Gate 1 に進みません。",
    "",
    "| 指標 | 基準 | 実測 | 照合 |",
    "|---|---|---|---|",
    ...ev.checks.map((c) => `| ${c.label} | ${c.target} | ${c.value} | ${c.status} |`),
    "",
    `- 広告費の合計（A・B）: ${yen(ev.totals.spend)}（上限 ${yen(GATE0_CRITERIA.adBudgetJpy)}）`,
    `- 判定の候補（下書き）: **${ev.candidate}**`,
    "",
    "### アンケートの割合（有効回答者が分母）",
    "",
    renderSurveyRates("課題該当率（先延ばしが「ほぼ毎日」「週に数回」。「答えたくない」は分母から除く）", stats.problem),
    renderSurveyRates("写真 2 回撮影の許容率（「受け入れられる」「条件によっては」。「わからない」は分母に残す）", stats.photo),
    renderSurveyRates("うち「受け入れられる」のみ", stats.photoYesOnly),
    "",
    "広告別:",
    "",
    ...byAd.map(([id, st]) => `- ${id}: 回答者 ${st.respondents}人、課題該当率 ${st.problem.rate === null ? NA : pct(st.problem.rate)}（${st.problem.hits}/${st.problem.valid}）、写真許容率 ${st.photo.rate === null ? NA : pct(st.photo.rate)}（${st.photo.hits}/${st.photo.valid}）`),
    "",
    "広告別の回答は人数が少なく、割合の幅が大きい。広告の優劣の根拠にしない。",
    "",
  ];
}

/** 媒体・配信面・LP 別の行。ビューがまだない DB（マイグレーションの適用前）では null（未取得） */
export async function fetchBySource(sql) {
  const [{ ready }] = await sql`select to_regclass('waitlist.funnel_by_source') is not null as ready`;
  return ready ? await sql`select * from waitlist.funnel_by_source` : null;
}

async function main() {
  const url = process.env.REPORT_DATABASE_URL;
  if (!url) throw new Error("REPORT_DATABASE_URL を指定してください");
  const csvPath = process.argv[2];
  const ad = aggregateAdMetrics(csvPath ? parseAdMetricsCsv(readFileSync(csvPath, "utf8")) : []);
  const { default: postgres } = await import("postgres");
  const sql = postgres(url, { max: 1, prepare: false });
  try {
    await sql`set default_transaction_read_only = on`;
    const funnel = await sql`select * from waitlist.funnel_by_creative`;
    const summary = await sql`select * from waitlist.signup_summary_by_creative`;
    // 段階別の期間の件数（重複除外は funnel_by_creative と同じ: イベント名ごとの異なる session_id。EXPERIMENT_PLAN.md 4.2）
    const stages = await sql`
      select
        coalesce(utm_content, '(none)') as utm_content,
        count(distinct session_id) filter (where name = 'scroll_50')::int as scroll_50_sessions,
        count(distinct session_id) filter (where name = 'cta_click')::int as cta_click_sessions,
        count(distinct session_id) filter (where name = 'form_start')::int as form_start_sessions,
        count(distinct session_id) filter (where name in ('cta_click', 'form_start'))::int as engaged_sessions
      from waitlist.events
      where not is_test and session_id is not null and name in ('scroll_50', 'cta_click', 'form_start')
      group by 1`;
    const dbDaily = await sql`
      select day::text as day, utm_content, lp_sessions, scroll_50_sessions, engaged_sessions, form_submit_sessions,
        signups_created, signups_confirmed, surveys_answered
      from waitlist.funnel_by_creative_daily`;
    const bySource = await fetchBySource(sql);
    const surveyRows = await sql`
      select survey, coalesce(utm_content, '(none)') as utm_content from waitlist.signups
      where not is_test and confirmed_at is not null and survey is not null`;
    const [{ test_signups: testSignups }] = await sql`
      select count(*)::int as test_signups from waitlist.signups where is_test`;
    const rows = computeRows({ funnel, summary, adMetrics: ad.perAd, stages });
    const daily = computeDaily({ dbDaily, adDaily: ad.daily });
    console.log(
      renderReport({ rows, survey: aggregateSurvey(surveyRows), surveyRows, testSignups, daily, csvTotal: ad.csvTotal, bySource, generatedAt: new Date().toISOString() }),
    );
  } finally {
    await sql.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : "report failed");
    process.exit(1);
  });
}
