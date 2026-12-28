import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SignupDone } from "@/components/lp/SignupDone";
import { CONFIRMATION_SUBJECT } from "@/lib/waitlist/confirmation-mail";

// 登録直後の画面の初期表示（サーバー側の描画。ボタンが出る時刻の動きは E2E で確かめる）
const html = (sender: { name?: string; address: string } | null) =>
  renderToStaticMarkup(createElement(SignupDone, { sender, onResend: async () => "ok" as const, now: () => 0 }));

describe("登録直後の画面（Issue #272 A-1）", () => {
  it("送信元と件名を示す", () => {
    const out = html({ name: "おふろクエスト", address: "noreply@mail.example.test" });
    expect(out).toContain("送信元");
    expect(out).toContain("おふろクエスト &lt;noreply@mail.example.test&gt;");
    expect(out).toContain("件名");
    expect(out).toContain(CONFIRMATION_SUBJECT);
  });

  it("送信元が分からないとき（ローカル開発など）は、送信元の行を出さず、件名は出す", () => {
    const out = html(null);
    expect(out).not.toContain("送信元</dt>");
    expect(out).toContain(CONFIRMATION_SUBJECT);
  });

  it("迷惑メールフォルダの案内を、注記ではなく本文の手順として出す", () => {
    const out = html({ address: "noreply@mail.example.test" });
    expect(out).toContain("メールが見当たらないとき");
    expect(out).toContain("<ol");
    expect(out).toContain("迷惑メールフォルダ");
    expect(out).toContain("ドメイン指定受信");
    expect(out).not.toContain('class="signup-done-sub"'); // 小さな注記（※）ではない
  });

  it("最初は再送ボタンを出さず、60 秒後に出ることを伝える", () => {
    const out = html(null);
    expect(out).not.toContain("確認メールを再送する");
    expect(out).toContain("あと約 60 秒");
  });

  it("完了の案内と、効果を断定する言い方がない", () => {
    const out = html(null);
    expect(out).toContain("確認メールを送りました");
    expect(out).toContain("登録を確認する");
    expect(out).not.toMatch(/必ず届|確実に届|100%|すぐ届/);
  });
});
