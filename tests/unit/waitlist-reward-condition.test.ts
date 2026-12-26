import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONFIRMATION_SUBJECT, REWARD_LP_LINE, REWARD_MAIL_LINE } from "@/lib/waitlist/reward";
import { buildConfirmationEmail } from "@/server/waitlist/email";

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

describe("特典は、登録の確認まで終えた方が対象（予定）と伝える（#258）", () => {
  it("確認メール（装飾あり・文字だけ）に条件の1行がある。件名は変えない", () => {
    const m = buildConfirmationEmail("https://ohuro.example/confirm?token=c", "https://ohuro.example/unsubscribe?token=u", { operatorName: "運営", contact: "a@example.com" });
    expect(m.subject).toBe("【おふろクエスト】事前登録の確認をお願いします");
    expect(m.text).toContain(REWARD_MAIL_LINE);
    expect(m.html).toContain(REWARD_MAIL_LINE);
  });

  it("特典は「予定」で、メールで送るとは書かない", () => {
    for (const line of [REWARD_MAIL_LINE, REWARD_LP_LINE]) {
      expect(line).toContain("予定");
      expect(line).not.toMatch(/メールで(特典を)?(お送り|送り)/);
    }
    expect(CONFIRMATION_SUBJECT).not.toContain("特典");
  });

  it("送信直後の画面に、未完了であること・件名・条件・期限切れのときの案内がある", () => {
    const form = read("src/components/lp/SignupForm.tsx");
    for (const part of ["登録は完了しません", "{CONFIRMATION_SUBJECT}", "対象になる予定です", "24時間以内", "もう一度登録してください"]) expect(form, part).toContain(part);
  });

  it("登録フォームのある3つの LP に条件がある", () => {
    for (const p of ["src/app/page.tsx", "src/app/yado/page.tsx", "src/app/yado2/page.tsx"]) expect(read(p), p).toContain("{REWARD_LP_LINE}");
  });
});
