import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TRIAL_LINKS } from "@/components/lp2/config";

// 新LP（/yado）の文言の安全確認。CLAUDE.md の禁止事項（効果の断定・未確定事項の確定・写真の扱い）を、
// ソースの文字列で機械的に守る。見た目の確認は PR のスクリーンショットで行う。
const page = readFileSync("src/app/yado/page.tsx", "utf8");
const parts = [page, readFileSync("src/components/lp2/Scenes.tsx", "utf8")].join("\n");

describe("新LP（/yado）の文言", () => {
  it("効果・精度・入浴の証明を断定する言い回しがない", () => {
    for (const bad of ["科学的", "医学的", "効果が実証", "必ず入浴", "確実に", "革新", "次世代", "入浴を証明します", "入浴の証明です"]) {
      expect(parts, bad).not.toContain(bad);
    }
  });

  it("「今だけ」「追加条件なし」「追加チケット」など、既存特典の外の約束や期間の示唆がない", () => {
    for (const bad of ["今だけ", "期間限定", "二度と", "追加条件なし", "追加チケット", "人数達成", "全員にプレゼント"]) {
      expect(page, bad).not.toContain(bad);
    }
  });

  it("特典は「プレゼント予定」で、配信停止・削除の扱いと、変更の可能性を書いている", () => {
    expect(page).toContain("プレゼント予定");
    expect(page).toContain("配信停止・登録データの削除をした方は受け取れません");
    expect(page).toContain("変更する場合があります");
  });

  it("タオル撮影の3つの説明（いつ・撮り直し・写真の扱い）と、証明ではない旨がある", () => {
    expect(page).toContain("各1回撮ると、新しいダンジョンが開きます");
    expect(page).toContain("撮り直し不要です");
    expect(page).toContain("端末の中だけで扱う設計方針");
    expect(page).toContain("入浴の証明ではありません");
  });

  it("写真の外部送信・サーバー保存を示唆する表現がない", () => {
    for (const bad of ["アップロード", "サーバーに保存", "クラウドに保存", "写真を送信してください", "顔写真", "全身"]) {
      expect(page, bad).not.toContain(bad);
    }
  });

  it("開発中の企画・イメージの注記を、タオルのカギと湯宿の広がりの両方に置いている", () => {
    expect(page.match(/※開発中の企画/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
    expect(page).toContain("開発中の企画・イメージ");
  });

  it("登録欄に、確認リンクで登録完了になる旨と確認メールの件名を書いている", () => {
    expect(page).toContain("届いた確認リンクを開くと、登録完了です");
    expect(page).toContain("【おふろクエスト】事前登録の確認をお願いします");
  });

  it("計測は既存の部品を使い、登録欄は #signup のままで、新しいイベント名を作っていない", () => {
    expect(page).toContain("HeroCta");
    expect(page).toContain("StickyCta");
    expect(page).toContain("TrackedSignupForm");
    expect(page).toContain('id="signup"');
    const cta = readFileSync("src/components/lp2/Cta.tsx", "utf8");
    expect(cta).toContain('track("cta_click")');
    expect(page).not.toMatch(/track\(\s*"/);
  });

  it("試遊のURLが未決のあいだは、入口のボタンを出さない（リンク切れ・仮のURLを置かない）", () => {
    expect(TRIAL_LINKS.yado === null || /^https:\/\//.test(TRIAL_LINKS.yado)).toBe(true);
    expect(TRIAL_LINKS.battle === null || /^https:\/\//.test(TRIAL_LINKS.battle)).toBe(true);
  });

  it("体験版（家具の配置）は端末の画面の中だけで動き、通信・記録をせず、開発中のデモと分かる注記がある", () => {
    const play = readFileSync("src/components/lp2/RoomPlayground.tsx", "utf8");
    for (const bad of ["fetch(", "XMLHttpRequest", "sendBeacon", "localStorage", "sessionStorage", "indexedDB", "track(", "/api/"]) {
      expect(play, bad).not.toContain(bad);
    }
    expect(play).toContain("※体験版（開発中のデモ・イメージ）です");
    expect(play).toContain("変わる場合があります");
    expect(page).toContain("<RoomPlayground />");
    expect(page).toContain("湯宿を試す");
    expect(page).toContain("おためしバトル");
    expect(page).toContain("<BattleDemo />");
  });
});
