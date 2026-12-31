import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BONUS_EMAIL_STOP_NOTE, BONUS_FREE_ITEM_NOTE, bonusNotifyNote } from "@/lib/lp/bonus-copy";

// トップページ（/）の事前登録特典の文言の確認（Issue #158）。
// 広告 v2（D-150-1）・新LP（/yado）と同じ強さの書き方（「プレゼント予定」・変更の可能性・受け取れない場合）を、
// ソースの文字列で機械的に守る。見た目の確認は PR のスクリーンショットで行う。
const page = readFileSync("src/app/page.tsx", "utf8");
const tracking = readFileSync("src/components/lp/Tracking.tsx", "utf8");
const all = [page, tracking].join("\n");

describe("トップページ（/）の事前登録特典の文言（#158）", () => {
  it("「今だけ」「期間限定」「二度と」「ここでしか」「追加条件なし」など、再入手の可否・期間・条件を断定する表現がない", () => {
    for (const bad of ["今だけ", "期間限定", "二度と", "ここでしか", "追加条件なし", "追加チケット", "全員にプレゼント", "先着", "残りわずか", "お早めに"]) {
      expect(all, bad).not.toContain(bad);
    }
  });

  it("特典を確約する言い方（「GET」「もらえます」など）がない", () => {
    // 「コインをGET」はゲームの仕組みの説明で、特典ではない（特典の見出し・帯・注記には使わない）
    expect(page).not.toContain("限定特典をGET");
    expect(all).not.toContain("もらえます");
    expect(all).not.toContain("必ずもらえ");
    expect(all).not.toContain("確実に");
  });

  it("特典の見出し・帯・メタ情報・固定の帯は、すべて「予定」と書いている", () => {
    expect(page).toContain("事前登録の特典（予定）");
    expect(page).toContain("事前登録で、両方プレゼント予定！");
    expect(page).toContain("特典をプレゼント予定！");
    expect(page).toContain("</strong>プレゼント予定");
    expect(page).toContain("「あさひぎつね」をプレゼント予定です。");
    expect(tracking).toContain("特典予定：無料10連＋あさひぎつね");
    // 「プレゼント！」（予定が付かない）の書き方に戻っていない
    expect(all).not.toMatch(/プレゼント[！!]/);
  });

  it("特典の注記に、内容は変更する場合があること・公開時に知らせること・配信停止や削除をした方は受け取れないことがある", () => {
    // 文言は src/lib/lp/bonus-copy.ts にある（#302。LINE の友だち追加を出しているときだけ「メールまたは LINE で」になる）
    expect(page).toContain("bonusNotifyNote(lineEnabled)");
    expect(bonusNotifyNote(false)).toContain("特典の内容・受け取りの条件・方法は、公開時にメールでお知らせします。内容は変更する場合があります。");
    expect(page).toContain("{BONUS_EMAIL_STOP_NOTE}");
    expect(BONUS_EMAIL_STOP_NOTE).toContain("配信停止・登録データの削除をした方は受け取れません");
    expect(page).toContain("再登場は未定です");
  });

  it("登録の直前（フォームの上）にも、変更の可能性と、受け取れない場合の注記がある", () => {
    const note = "特典の内容は変更する場合があります。{BONUS_EMAIL_STOP_NOTE}";
    expect(page).toContain(note);
    expect(page.indexOf(note)).toBeLessThan(page.indexOf("<TrackedSignupForm />"));
    // 特典が無料のアプリ内アイテムで、購入・課金が条件でない旨（#302）も、フォームの上にある
    const free = page.lastIndexOf("{BONUS_FREE_ITEM_NOTE}");
    expect(free).toBeGreaterThan(-1);
    expect(free).toBeLessThan(page.indexOf("<TrackedSignupForm />"));
    expect(BONUS_FREE_ITEM_NOTE).toContain("購入や課金は、特典の条件ではありません");
  });

  it("よくある質問の「登録は解除できますか？」に、解除すると特典を受け取れない旨がある", () => {
    expect(page).toContain("解除すると、事前登録の特典は受け取れません。");
  });
});
