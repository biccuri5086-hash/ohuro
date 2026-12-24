import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// 作り直した LP（/yado2。Issue #233）の文言と構成の安全確認。見た目は PR のスクリーンショットで確かめる。
const page = readFileSync("src/app/yado2/page.tsx", "utf8");
const at = (needle: string) => {
  const i = page.indexOf(needle);
  expect(i, needle).toBeGreaterThan(-1);
  return i;
};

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

  it("敵全体は「やみの精」と呼ぶ（D-233-1）", () => {
    expect(page).toContain("「やみの精」が、町のお湯をよごしている。");
    expect(page).toContain("やみの精とバトル。");
  });

  it("三すくみの向きが、おためしバトルの計算と同じ（水→泡→お湯→水）", () => {
    expect(page).toContain("属性は三すくみ。水は泡に強く、泡はお湯に強く、お湯は水に強い。");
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
