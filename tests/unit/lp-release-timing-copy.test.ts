import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// トップページ（/）の公開時期の文言の確認（Issue #277・D-277-1）。
// 公開は「2027年春ごろ（予定。変わる場合がある）」（D-191-4 の 3）。/yado・確認メール・登録完了画面と同じ強さの書き方にそろえ、
// 「公開日未定」「未定です。公開が決まったら」に戻らないこと、断定にしないことを、ソースの文字列で機械的に守る。
// 見た目の確認は PR のスクリーンショットで行う。
const page = readFileSync("src/app/page.tsx", "utf8");

/** FAQ の「いつ公開されますか？」の回答の文字列（page.tsx の FAQ 配列から取り出す） */
function releaseAnswer(): string {
  const m = page.match(/q: "いつ公開されますか？",\s*a: "([^"]*)"/);
  expect(m, "FAQ「いつ公開されますか？」が見つからない").not.toBeNull();
  return m![1]!;
}

describe("トップページ（/）の公開時期の文言（#277）", () => {
  it("「公開日未定」「未定です。公開が決まったら」に戻っていない", () => {
    expect(page).not.toContain("公開日未定");
    expect(page).not.toContain("未定です。公開が決まったら");
  });

  it("帯に「2027年春ごろ公開予定」と書いている", () => {
    expect(page).toContain('<span className="dev-pill">開発中のアプリです・2027年春ごろ公開予定</span>');
  });

  it("FAQ「いつ公開されますか？」は、2027年春ごろの予定で、変わる場合があると書き、断定していない", () => {
    const a = releaseAnswer();
    expect(a).toContain("2027年春ごろ");
    expect(a).toContain("予定しています");
    expect(a).toContain("変わる場合があります");
    expect(a).toContain("決まったら、事前登録した方にメールでお知らせします");
    for (const bad of ["必ず", "確実", "決定しました", "公開します。", "公開されます"]) {
      expect(a, bad).not.toContain(bad);
    }
  });

  it("FAQ「iPhone・Androidで使えますか？」は、公開の時期を「未定」と書かず、対応機種・OS の版だけを未定としている", () => {
    const m = page.match(/q: "iPhone・Androidで使えますか？",\s*a: "([^"]*)"/);
    expect(m, "FAQ「iPhone・Androidで使えますか？」が見つからない").not.toBeNull();
    const a = m![1]!;
    expect(a).not.toContain("公開の時期");
    expect(a).toContain("App Store・Google Play での公開を目指していますが");
    expect(a).toContain("対応する機種・OS のバージョンは未定です");
  });

  it("公開時期の「2027年春ごろ」は、帯と FAQ のほかに新しく書き足していない", () => {
    expect(page.match(/2027年春ごろ/g)).toHaveLength(2);
  });
});
