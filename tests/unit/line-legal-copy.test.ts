import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement, type ComponentType } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LineAddFriendView } from "@/components/lp/LineAddFriend";
import { LINE_ADD_FRIEND_COPY } from "@/lib/line/copy";
import { BONUS_EMAIL_STOP_NOTE, BONUS_FREE_ITEM_NOTE, bonusNotifyNote } from "@/lib/lp/bonus-copy";

// LINE の導線・プライバシーポリシー・LP の特典の注記の確認（Issue #302）。
// 法務の確認（個人情報保護法・景品表示法）の代わりではない。文言の「必須項目がある」「断定表現がない」を機械的に守るためのテスト。
// 見た目の確認は PR のスクリーンショットで行う。

const COMMON = "https://lin.ee/common-test"; // テスト用（実在する友だち追加 URL ではない）

// 効果・特典・結果を断定する言い回し（CLAUDE.md 0 章・3 章 13）。LP・ポリシー・LINE の文言のどこにも出さない
const ASSERTIVE_WORDS = ["必ず", "確実", "間違いなく", "絶対", "効果", "医学", "科学", "治る", "治り", "証明します", "保証"];

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  vi.doUnmock("next/image");
});

async function renderPrivacy(env: Record<string, string>) {
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  vi.resetModules();
  const mod = await import("@/app/privacy/page");
  return renderToStaticMarkup(mod.default());
}

function text(html: string): string {
  return html.replace(/<[^>]+>/g, "");
}

describe("LINE の注記（ボタンの近く）", () => {
  it("相談役の指定の文言を含み、メール登録とは別の手続きと、特典のご案内（予定）に触れる", () => {
    expect(LINE_ADD_FRIEND_COPY.note).toContain("リリース時のお知らせをお送りします（不要な場合はいつでもブロックできます）");
    expect(LINE_ADD_FRIEND_COPY.note).toContain("メール登録とは別の手続き");
    expect(LINE_ADD_FRIEND_COPY.note).toContain("特典のご案内");
    expect(LINE_ADD_FRIEND_COPY.note).toContain("予定");
    expect(LINE_ADD_FRIEND_COPY.note).toContain("（仮）");
  });
  it("注記はボタンの直後に出る", () => {
    const html = renderToStaticMarkup(createElement(LineAddFriendView, { url: COMMON }));
    expect(html.indexOf(LINE_ADD_FRIEND_COPY.button)).toBeGreaterThan(-1);
    expect(html.indexOf("リリース時のお知らせをお送りします")).toBeGreaterThan(html.indexOf(LINE_ADD_FRIEND_COPY.button));
  });
  it("注記に、断定表現・特典の中身・課金等の条件の言い切りがない", () => {
    const all = Object.values(LINE_ADD_FRIEND_COPY).join("\n");
    for (const word of ASSERTIVE_WORDS) expect(all, word).not.toContain(word);
    // 特典の中身・条件は LP の注記（bonus-copy）に合わせ、LINE の注記では書かない。「条件なし」とも書かない
    for (const word of ["プレゼント", "ガチャ", "あさひぎつね", "条件はありません", "課金等", "無料"]) expect(all, word).not.toContain(word);
  });
});

describe("特典の注記（トップページ・/yado・/yado2 で共通）", () => {
  it("特典が無料のアプリ内のゲームアイテムで、購入や課金は条件でない", () => {
    expect(BONUS_FREE_ITEM_NOTE).toContain("無料のアプリ内のゲームアイテム");
    expect(BONUS_FREE_ITEM_NOTE).toContain("購入や課金は、特典の条件ではありません");
  });
  it("受け取れない場合の注記は、メールについてだけ書く（LINE のブロックの扱いは書かない。D-302-2 は承認済みだが、LP に書く文言は別に承認が要るため）", () => {
    expect(BONUS_EMAIL_STOP_NOTE).toContain("メールの配信停止・登録データの削除をした方は受け取れません");
    for (const note of [BONUS_EMAIL_STOP_NOTE, bonusNotifyNote(true), bonusNotifyNote(false), BONUS_FREE_ITEM_NOTE]) {
      expect(note).not.toContain("ブロック");
    }
  });
  it("受け取りの案内は、LINE を出していないときは「メールで」、出しているときは「メールまたは LINE で」", () => {
    expect(bonusNotifyNote(false)).toBe("特典の内容・受け取りの条件・方法は、公開時にメールでお知らせします。内容は変更する場合があります。");
    expect(bonusNotifyNote(true)).toBe("特典の内容・受け取りの条件・方法は、公開時にメールまたは LINE でお知らせします。内容は変更する場合があります。");
  });
  it("断定表現・確約の言い方がない", () => {
    const all = [BONUS_FREE_ITEM_NOTE, BONUS_EMAIL_STOP_NOTE, bonusNotifyNote(true), bonusNotifyNote(false)].join("\n");
    for (const word of [...ASSERTIVE_WORDS, "もらえます", "今だけ", "期間限定", "追加条件なし", "条件なし"]) expect(all, word).not.toContain(word);
  });
  it("トップページ・/yado・/yado2 が、この共通の文言を使っている", () => {
    const home = readFileSync("src/app/page.tsx", "utf8");
    for (const word of ["BONUS_FREE_ITEM_NOTE", "BONUS_EMAIL_STOP_NOTE", "bonusNotifyNote(lineEnabled)", "isLineAddFriendEnabled()"]) {
      expect(home, word).toContain(word);
    }
    for (const path of ["src/app/yado/page.tsx", "src/app/yado2/page.tsx"]) {
      const page = readFileSync(path, "utf8");
      expect(page, path).toContain("BONUS_FREE_ITEM_NOTE");
      expect(page, path).toContain("（メールの配信停止・登録データの削除をした方は受け取れません）");
      // 配信停止・削除の注記は、「メールの」を付けずに書かない
      expect(page, path).not.toMatch(/[^ルの]配信停止・登録データの削除をした方は受け取れません/);
    }
  });
});

describe("トップページ（/）の描画", () => {
  async function renderHome(env: Record<string, string>) {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    vi.resetModules();
    vi.doMock("next/image", () => ({
      default: (props: { alt?: string }) => createElement("img", { alt: props.alt ?? "" }),
    }));
    const mod = (await import("@/app/page")) as { default: ComponentType };
    return renderToStaticMarkup(createElement(mod.default));
  }

  it("LINE の URL が未設定: 「メールで」とだけ書き、LINE の語を出さない。無料のゲームアイテムの注記がある", async () => {
    const html = await renderHome({ NEXT_PUBLIC_LINE_ADD_FRIEND_URL: "" });
    const t = text(html);
    expect(t).toContain(bonusNotifyNote(false));
    expect(t).not.toContain("メールまたは LINE");
    expect(t).not.toContain("LINE");
    expect(t).toContain(BONUS_FREE_ITEM_NOTE);
    expect(t).toContain(BONUS_EMAIL_STOP_NOTE);
  });

  it("LINE の URL を設定: 受け取りの案内が「メールまたは LINE で」になる。配信停止の注記はメールのまま、LINE のブロックの扱いは書かない", async () => {
    const html = await renderHome({ NEXT_PUBLIC_LINE_ADD_FRIEND_URL: COMMON });
    const t = text(html);
    expect(t).toContain(bonusNotifyNote(true));
    expect(t).not.toContain(bonusNotifyNote(false));
    expect(t).toContain(BONUS_EMAIL_STOP_NOTE);
    expect(t).not.toContain("ブロック");
  });

  it("特典の注記は、公開前の確約にならないよう「予定」「変更する場合があります」を保つ（ページ内に 2 か所とも）", async () => {
    const t = text(await renderHome({}));
    expect(t.split(BONUS_FREE_ITEM_NOTE).length - 1).toBe(2);
    expect(t).toContain("特典の内容は変更する場合があります。");
  });

  it("運営者と連絡先が未設定のときは、フッターに出さない。両方あるときだけ出す", async () => {
    const off = text(await renderHome({ OPERATOR_NAME: "", OPERATOR_CONTACT: "" }));
    expect(off).not.toContain("運営：");
    expect(off).not.toContain("お問い合わせ：");
    // 片方だけのときも出さない（/yado と同じ）
    const onlyName = text(await renderHome({ OPERATOR_NAME: "テスト運営者", OPERATOR_CONTACT: "" }));
    expect(onlyName).not.toContain("運営：");
    const on = text(await renderHome({ OPERATOR_NAME: "テスト運営者", OPERATOR_CONTACT: "test-contact" }));
    expect(on).toContain("運営：テスト運営者");
    expect(on).toContain("お問い合わせ：test-contact");
    // プライバシーポリシーへのリンクは、これまでどおり出る
    expect(on).toContain("プライバシーポリシー");
  });

  it("効果・結果を断定する表現がない", async () => {
    const t = text(await renderHome({ NEXT_PUBLIC_LINE_ADD_FRIEND_URL: COMMON }));
    for (const word of ASSERTIVE_WORDS) expect(t, word).not.toContain(word);
  });
});

describe("LP のソース（/yado・/yado2・トップ）に、効果・結果を断定する表現がない", () => {
  it("読み上げ用の見出しも含め、断定表現を使っていない", () => {
    const sources = ["src/app/page.tsx", "src/app/yado/page.tsx", "src/app/yado2/page.tsx", "src/components/lp/Tracking.tsx", "src/lib/lp/bonus-copy.ts"];
    for (const path of sources) {
      const body = readFileSync(path, "utf8")
        // コメント行は、禁止語を説明に使うことがあるため除く
        .split("\n")
        .filter((line) => !/^\s*(\/\/|\/\*|\*|\{\/\*)/.test(line))
        .join("\n");
      for (const word of ASSERTIVE_WORDS) expect(body, `${path}: ${word}`).not.toContain(word);
    }
  });
});

describe("プライバシーポリシー: LINE 公式アカウントにおける情報の取り扱い（10 章）", () => {
  it("LINE の URL が未設定なら、LINE に関する記載は一切出ず、「改定」は 10 章のまま（これまでの文書のまま）", async () => {
    const t = text(await renderPrivacy({ NEXT_PUBLIC_LINE_ADD_FRIEND_URL: "" }));
    expect(t).not.toContain("LINE");
    expect(t).not.toContain("LINEヤフー");
    expect(t).toContain("10. 改定");
    expect(t).not.toContain("11. 改定");
    expect(t).not.toContain("10. LINE");
  });

  it("LINE の URL を設定すると、独立した 10 章が出て、「改定」は 11 章になる", async () => {
    const t = text(await renderPrivacy({ NEXT_PUBLIC_LINE_ADD_FRIEND_URL: COMMON }));
    expect(t).toContain("10. LINE公式アカウントにおける情報の取り扱い（仮・法務確認前）");
    expect(t).toContain("11. 改定");
    expect(t).not.toContain("10. 改定");
    // 章の順番: 9 お問い合わせ → 10 LINE → 11 改定
    expect(t.indexOf("9. お問い合わせ")).toBeLessThan(t.indexOf("10. LINE公式アカウント"));
    expect(t.indexOf("10. LINE公式アカウント")).toBeLessThan(t.indexOf("11. 改定"));
    // 旧 5-2 章は残っていない
    expect(t).not.toContain("5-2.");
  });

  it("必須項目: 取得する情報・利用目的・第三者提供と外部送信（LINEヤフー株式会社）・停止方法（ブロック）・ログイン／ID 連携を行わない旨", async () => {
    const t = text(await renderPrivacy({ NEXT_PUBLIC_LINE_ADD_FRIEND_URL: COMMON }));
    const chapter = t.slice(t.indexOf("10. LINE公式アカウント"), t.indexOf("11. 改定"));
    // 取得する情報
    for (const part of ["表示名", "アイコン画像", "プロフィール情報", "友だちの人数", "お問い合わせの内容"]) expect(chapter, part).toContain(part);
    // 現在参照する情報と、将来取得する情報を分ける。LINE のユーザー ID は現在は取得・保存していない（Codex 指摘 P2・DATA_HANDLING.md と一致）
    expect(chapter).toContain("現在: LINE 公式アカウントの管理画面で参照できる範囲の、友だち追加した方のプロフィール情報");
    expect(chapter).toContain("LINE のユーザー ID は、現在は取得・保存していません");
    expect(chapter).toContain("将来: LINE のユーザー ID を取得する");
    expect(chapter).toContain("事前に本ポリシーを改定してお知らせします");
    // 「ユーザー ID を取得する／保有する」と現在形で断定する書き方は残っていない
    expect(chapter).not.toContain("取得する情報: LINE のユーザー ID");
    expect(chapter).not.toContain("友だち情報（LINE のユーザー ID");
    // 利用目的
    for (const part of ["アプリのリリース通知", "事前登録特典のご案内", "重要なお知らせの配信", "お問い合わせへの対応"]) expect(chapter, part).toContain(part);
    // 第三者提供・外部送信
    expect(chapter).toContain("法令に基づく場合を除き、ご本人の同意なく第三者に提供しません");
    expect(chapter).toContain("LINEヤフー株式会社のプラットフォーム上で運営されており");
    expect(chapter).toContain("同社のシステム上で処理されます");
    // 停止方法
    expect(chapter).toContain("LINE 上でこの公式アカウントをブロックすると、いつでも配信を停止できます");
    // ログイン・ID 連携は行わない（行う場合は事前に改定）
    expect(chapter).toContain("「LINE ログイン」");
    expect(chapter).toContain("ID 連携");
    expect(chapter).toContain("行っていません");
    expect(chapter).toContain("事前に本ポリシーを改定してお知らせします");
    // 友だち追加はメール登録とは別の手続き。仮・法務確認前であること
    expect(chapter).toContain("メールでの事前登録とは別の手続きです");
    expect(t).toContain("この章の文言は仮です。法務の確認を経て、公開前に確定します。");
  });

  it("保存期間（D-302-3・承認）: お問い合わせは対応が終わってから 30 日、友だち情報はメールと同じ期間（公開のお知らせから 6 か月／友だち追加から 2 年のいずれか早いほう）。DB には保存していない旨と、保存する場合は事前に改定する旨", async () => {
    const t = text(await renderPrivacy({ NEXT_PUBLIC_LINE_ADD_FRIEND_URL: COMMON }));
    const chapter = t.slice(t.indexOf("10. LINE公式アカウント"), t.indexOf("11. 改定"));
    expect(chapter).toContain("保存期間:");
    // ① お問い合わせの内容
    expect(chapter).toContain("お問い合わせの内容: 対応が終わってから 30 日で削除します");
    // 6 章の「確認されなかった登録: 登録から 30 日」と混同しない注記
    expect(chapter).toContain("6 章の「確認されなかった登録」の 30 日とは別の期間です");
    // ② 友だち情報（メールの登録と同じ期間。6 章の言い回しとそろえる）
    expect(chapter).toContain("LINE 公式アカウントの管理画面（LINEヤフー株式会社のシステム）にあり、当方のデータベースには保存していません");
    expect(chapter).toContain("公開のお知らせを送ってから 6 か月、または友だち追加から 2 年のいずれか早いほう");
    expect(chapter).toContain("ブロックしても、この期間は変わりません");
    // LINE のユーザー ID は現在取得していないため、保存期間の対象になる情報がない。取得するようになったら、保存期間を含めて改定
    expect(chapter).toContain("LINE のユーザー ID: 現在は取得していないため、保存しているものはありません");
    expect(chapter).toContain("取得するようになった場合は、保存期間を含めて、事前に本ポリシーを改定してお知らせします");
    // データベースに保存するようになる場合は、事前に改定
    expect(chapter).toContain("友だち情報を当方のデータベースに保存するようになる場合は、事前に本ポリシーを改定してお知らせします");
    // LINEヤフー株式会社の定めにも従う（残す）
    expect(chapter).toContain("LINE 上の情報の保存・削除は、LINEヤフー株式会社の定めにも従います");
    // 6 章（メール）の既存の期間と言い回しが一致している
    expect(t).toContain("登録を確認したメールアドレスと関連する情報: 公開のお知らせを送ってから 6 か月、または登録から 2 年のいずれか早いほう");
    expect(t).toContain("確認されなかった登録（確認メールのリンクが押されていないもの）: 登録から 30 日");
    // 保存期間の項目で、LINE のブロックと特典の関係は書かない（D-302-2 は承認済みだが、文言は別に承認が要るため）
    expect(chapter).not.toContain("特典を受け取");
  });

  it("LINE の URL が未設定なら、保存期間の記載（LINE の 30 日・友だち情報）は出ない。6 章（メール）の期間は変わらない", async () => {
    const t = text(await renderPrivacy({ NEXT_PUBLIC_LINE_ADD_FRIEND_URL: "" }));
    expect(t).not.toContain("対応が終わってから 30 日");
    expect(t).not.toContain("友だち情報");
    expect(t).not.toContain("友だち追加から 2 年");
    expect(t).toContain("登録を確認したメールアドレスと関連する情報: 公開のお知らせを送ってから 6 か月、または登録から 2 年のいずれか早いほう");
    expect(t).toContain("確認されなかった登録（確認メールのリンクが押されていないもの）: 登録から 30 日");
  });

  it("LINE の URL を設定したとき、1 章（取得する情報）と 2 章（利用目的）から 10 章を指す", async () => {
    const t = text(await renderPrivacy({ NEXT_PUBLIC_LINE_ADD_FRIEND_URL: COMMON }));
    expect(t).toContain("LINE 公式アカウントを友だち追加した方については、10 章に記載する情報");
    expect(t).toContain("LINE 公式アカウントでの連絡の目的は、10 章に記載します");
  });

  it("1 章の「写真は取得しません」と、10 章のアイコン画像の取得が矛盾しない（LINE を出すときだけ、10 章を指す）", async () => {
    const off = text(await renderPrivacy({ NEXT_PUBLIC_LINE_ADD_FRIEND_URL: "" }));
    expect(off).toContain("氏名・住所・電話番号・写真は取得しません。");
    const on = text(await renderPrivacy({ NEXT_PUBLIC_LINE_ADD_FRIEND_URL: COMMON }));
    expect(on).not.toContain("氏名・住所・電話番号・写真は取得しません。");
    expect(on).toContain("氏名・住所・電話番号・写真は取得しません（LINE 公式アカウントを友だち追加した方については、アイコン画像などのプロフィール情報を含め、10 章のとおりです）。");
  });

  it("LINE と X の表示の 4 通りで、章の番号が飛ばない・重ならない（9 章の次から LINE → X → 改定 の順）", async () => {
    const X = "https://x.com/ohuroquest"; // テスト用
    const cases: { line: string; x: string; expected: string[] }[] = [
      { line: "", x: "", expected: ["10. 改定"] },
      { line: COMMON, x: "", expected: ["10. LINE公式アカウント", "11. 改定"] },
      { line: "", x: X, expected: ["10. X（旧 Twitter）の公式アカウントへのリンク", "11. 改定"] },
      { line: COMMON, x: X, expected: ["10. LINE公式アカウント", "11. X（旧 Twitter）の公式アカウントへのリンク", "12. 改定"] },
    ];
    for (const c of cases) {
      const html = await renderPrivacy({ NEXT_PUBLIC_LINE_ADD_FRIEND_URL: c.line, NEXT_PUBLIC_X_PROFILE_URL: c.x });
      // 章の見出し（h2）の番号だけを取り出し、1 から連番であること（飛ばない・重ならない）を確かめる
      const headings = [...html.matchAll(/<h2>(.*?)<\/h2>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, ""));
      const numbers = headings.map((h) => Number(/^(\d+)\./.exec(h)?.[1]));
      expect(numbers, `${c.line}|${c.x}`).toEqual(headings.map((_, i) => i + 1));
      // 期待する見出しが、期待する順に並ぶ
      const t = text(html);
      let at = t.indexOf("9. お問い合わせ");
      for (const e of c.expected) {
        const i = t.indexOf(e);
        expect(i, `${c.line}|${c.x}: ${e}`).toBeGreaterThan(at);
        at = i;
      }
      // 旧番号（5-2・5-3）は残っていない
      expect(t).not.toContain("5-2.");
      expect(t).not.toContain("5-3.");
      // 1・2 章から LINE の章（常に 10 章）を指す記述は、LINE を出すときだけある
      expect(t.includes("10 章に記載する情報")).toBe(c.line !== "");
      expect(t.includes("10 章に記載します")).toBe(c.line !== "");
      // X の記載は X を出すときだけ
      expect(t.includes("X 社（X Corp.）のサービスに移ります")).toBe(c.x !== "");
      expect(t.includes("X の「フォローする」リンクの押下の記録")).toBe(c.x !== "");
    }
  });

  it("ポリシー全体に、効果・結果を断定する表現がない（LINE あり・なし）", async () => {
    for (const url of ["", COMMON]) {
      const t = text(await renderPrivacy({ NEXT_PUBLIC_LINE_ADD_FRIEND_URL: url }));
      for (const word of ASSERTIVE_WORDS) expect(t, `${url}: ${word}`).not.toContain(word);
    }
  });
});
