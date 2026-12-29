import { existsSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { LP_LATER_NOTE, LP_SHOW_BATTLE } from "@/lib/lp-flags";

// 描画した HTML で確かめるため、画像の部品と登録者数（DB）は置き換える
vi.mock("next/image", () => ({ default: (p: { alt?: string }) => createElement("img", { alt: p.alt ?? "" }) }));
vi.mock("@/server/waitlist/public-count", () => ({ getPublicSignupCount: async () => null }));

// 作り直した LP（/yado2。Issue #233）の文言と構成の安全確認。見た目は PR のスクリーンショットで確かめる。
const page = readFileSync("src/app/yado2/page.tsx", "utf8");
const at = (needle: string) => {
  const i = page.indexOf(needle);
  expect(i, needle).toBeGreaterThan(-1);
  return i;
};

let html = "";
// タグを除いた文字（Ph が文を細かい span に分けるため、文言はこちらで確かめる）
const plain = (h: string) => h.replace(/<[^>]+>/g, "");
let text = "";
// html の a から b までを、タグを除いた文字で返す（a・b が無ければ失敗にする）
const between = (a: string, b: string) => {
  const i = html.indexOf(a);
  const j = html.indexOf(b, i);
  expect(i, a).toBeGreaterThan(-1);
  expect(j, b).toBeGreaterThan(i);
  return plain(html.slice(i, j));
};
beforeAll(async () => {
  const { default: Yado2Lp } = await import("@/app/yado2/page");
  html = renderToStaticMarkup(await Yado2Lp());
  text = plain(html);
});

describe("作り直した LP（/yado2）", () => {
  it("効果・入浴の証明の断定、あおり、偽の実績がない", () => {
    for (const bad of ["科学的", "医学的", "効果が実証", "必ず入", "確実に", "入浴を証明します", "入浴の証明です", "今だけ", "期間限定", "残りわずか", "お早めに", "追加条件なし", "利用者の声", "満足度", "人気No", "データ収集は一切"]) {
      expect(page, bad).not.toContain(bad);
    }
  });

  it("開発中・予定・仮であることを書いている", () => {
    for (const part of ["開発中", "2027年春ごろ公開予定", "プレゼント予定！", "特典予定：無料10連＋あさひぎつね", "コイン25％アップ（仮）", "内容・価格・時期は、変わる場合があります"]) expect(page, part).toContain(part);
  });

  it("写真は任意で、端末の外に出さず、証明ではないと書く。撮るページの部品は使わない", () => {
    for (const part of ["撮らなくても、OK", "写真は、端末の外に出ません", "入浴の証明ではありません", "サーバーにも、外部のAIにも送りません", "その一歩を応援する、小さなボーナスです。"]) expect(page, part).toContain(part);
    for (const bad of ["getUserMedia", 'type="file"', "fetch("]) expect(page, bad).not.toContain(bad);
  });

  it("順番：お湯わらし → 物語 → 流れ → 特典と登録 → パシャリ → 遊ぶ → 質問", () => {
    const order = ['id="wara-title"', 'id="world-title"', 'id="flow-title"', 'id="signup-title"', 'id="signup"', 'id="pasha-title"', 'id="play-title"', 'id="faq-title"'].map(at);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("敵全体は「やみの精」と呼ぶ（D-233-1）。「やみの精とバトル」は、凍結 D-323-2 のあいだ表示しない（コードには残す）", () => {
    expect(page).toContain("「やみの精」が、町のお湯をよごしている。");
    expect(page).toContain("やみの精とバトル。");
    expect(text).toContain("「やみの精」が、町のお湯をよごしている。");
    expect(text).not.toContain("やみの精とバトル");
  });

  it("三すくみの向きが、おためしバトルの計算と同じ（水→泡→お湯→水）。相性の図は、凍結 D-323-2 のあいだ表示しない", () => {
    expect(page).toContain("属性は三すくみ。水は泡に強く、泡はお湯に強く、お湯は水に強い。");
    expect(text).not.toContain("三すくみ");
    expect(text).not.toContain("矢印の先に、強い");
    // 3体の名前は残す
    for (const name of ["ゆのすけ", "みずはね", "あわもこ"]) expect(text, name).toContain(name);
  });

  it("人数のおまけは予定・目標と書き、数え方・受け取り方の条件を載せる", () => {
    for (const part of ["おまけも増える予定です（人数は目標）", "50人", "100人", "150人", "人数の数え方・受け取り方", "メールの確認まで終えた人の数", "配信停止・登録データの削除をした方は受け取れません"]) expect(page, part).toContain(part);
  });

  it("登録者数は、サーバーで数えた値だけを使い、無いときは出さない", () => {
    expect(page).toContain("getPublicSignupCount()");
    expect(page).toContain("count !== null ?");
    expect(page).toContain("export const revalidate = 600");
  });
});

describe("/yado2 のおためしバトルを隠し、注記を付ける（Issue #327・D-323-7）", () => {
  it("隠し方は設定値 1 つ（LP_SHOW_BATTLE = false。凍結 D-323-2）で、バトルのコードは残し、ページも import したまま", () => {
    expect(LP_SHOW_BATTLE).toBe(false);
    expect(readFileSync("src/lib/lp-flags.ts", "utf8")).toContain("凍結 D-323-2");
    for (const f of ["Battle.tsx", "art.tsx", "battle.module.css", "demoState.ts", "engine.ts"]) {
      expect(existsSync(`src/components/lp2/battle/${f}`), f).toBe(true);
    }
    expect(page).toContain('import { BattleDemo } from "@/components/lp2/battle/Battle";');
  });

  it("おためしバトル（BattleDemo・切り替えのタブ）とバトルの文言を描画しない。遊んでみようは湯宿を試すだけ", () => {
    for (const bad of ["おためしバトル", 'id="battle-demo"', 'role="tablist"', "バトルやミッションで", "やみの精とバトル", "番人は水属性", "登録はいりません"]) {
      expect(html, bad).not.toContain(bad);
      expect(text, bad).not.toContain(bad);
    }
    expect(text).not.toMatch(/バトル(?!等の要素)/);
    const play = html.slice(html.indexOf('id="play-title"'), html.indexOf('id="faq-title"'));
    expect(play).toContain('id="room-playground"');
  });

  it("冒険の説明（ゲームの流れ）に注記がある。文言は効果を断定しない", () => {
    expect(LP_LATER_NOTE).toBe("※バトル等の要素は、リリース後のアップデートで順次追加予定です（試作中）");
    const flow = between('id="flow-title"', 'id="signup-title"');
    expect(flow).toContain("冒険に出る");
    expect(flow).toContain(LP_LATER_NOTE);
    expect(text.split(LP_LATER_NOTE).length - 1).toBe(1);
    // コインの出どころは、MVP の入浴の記録（D-323-2 の 1）
    expect(flow).toContain("おふろの記録で、");
  });

  it("町づくりの説明（物語）は隠さず、「リリース後に追加」の注記の対象に入れない（町はストア公開から遊べる予定。D-327-1 の提案）", () => {
    const story = between('id="world-title"', 'id="flow-title"');
    expect(story).toContain("「湯の力」で、町を取り戻そう。");
    // 町の絵は、開発中のものと分かる代替テキストのまま
    expect(html.slice(html.indexOf('id="world-title"'), html.indexOf('id="flow-title"'))).toContain("開発中のイメージ");
    expect(story).not.toContain(LP_LATER_NOTE);
    expect(story).not.toContain("リリース後");
  });

  it("特典（あさひぎつね・無料10連・人数のおまけ）と開発中の表示は、描画にも残る", () => {
    for (const part of ["特典予定：無料10連＋あさひぎつね", "あさひぎつね", "無料10連", "10連ガチャをもう1回", "15,000コイン", "限定の家具", "開発中", "内容・価格・時期は、変わる場合があります"]) {
      expect(text, part).toContain(part);
    }
  });
});
