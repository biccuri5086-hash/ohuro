import { describe, expect, it } from "vitest";
import {
  CONFIRMATION_SUBJECT,
  formatSenderDisplay,
  parseSenderDisplay,
  readSenderDisplay,
  RESEND_MAX_FROM_SCREEN,
  RESEND_WAIT_MS,
  resendAvailability,
} from "@/lib/waitlist/confirmation-mail";
import { WAITLIST_LIMITS } from "@/server/waitlist/config";
import { buildConfirmationEmail } from "@/server/waitlist/email";

describe("送信元の表示（EMAIL_FROM の分解）", () => {
  it("「表示名 <アドレス>」を分ける", () => {
    expect(parseSenderDisplay("おふろクエスト <noreply@mail.example.jp>")).toEqual({ name: "おふろクエスト", address: "noreply@mail.example.jp" });
    expect(parseSenderDisplay('"おふろクエスト" <noreply@mail.example.jp>')).toEqual({ name: "おふろクエスト", address: "noreply@mail.example.jp" });
  });

  it("アドレスだけでも扱える。表示名がなければ名前は付けない", () => {
    expect(parseSenderDisplay("noreply@mail.example.jp")).toEqual({ address: "noreply@mail.example.jp" });
    expect(parseSenderDisplay("<noreply@mail.example.jp>")).toEqual({ address: "noreply@mail.example.jp" });
  });

  it("未設定・解釈できない値は null（画面では送信元の行を出さない）", () => {
    expect(parseSenderDisplay(undefined)).toBeNull();
    expect(parseSenderDisplay("")).toBeNull();
    expect(parseSenderDisplay("not an address")).toBeNull();
    expect(parseSenderDisplay("名前 <broken>")).toBeNull();
  });

  it("画面用の 1 行にする", () => {
    expect(formatSenderDisplay({ name: "おふろクエスト", address: "noreply@mail.example.jp" })).toBe("おふろクエスト <noreply@mail.example.jp>");
    expect(formatSenderDisplay({ address: "noreply@mail.example.jp" })).toBe("noreply@mail.example.jp");
  });

  it("応答から読んだ値は、形が正しいものだけ使う", () => {
    expect(readSenderDisplay({ name: "おふろクエスト", address: "noreply@mail.example.jp" })).toEqual({ name: "おふろクエスト", address: "noreply@mail.example.jp" });
    expect(readSenderDisplay({ address: "noreply@mail.example.jp" })).toEqual({ address: "noreply@mail.example.jp" });
    expect(readSenderDisplay(null)).toBeNull();
    expect(readSenderDisplay("noreply@mail.example.jp")).toBeNull();
    expect(readSenderDisplay({ address: 1 })).toBeNull();
    expect(readSenderDisplay({ address: "<script>@x.jp" })).toBeNull();
    expect(readSenderDisplay({ name: 1, address: "a@b.jp" })).toBeNull();
  });
});

describe("確認メールの件名", () => {
  it("画面に出す件名と、実際のメールの件名が同じ定義", () => {
    const { subject } = buildConfirmationEmail("https://ohuro.example/confirm?token=x", "https://ohuro.example/unsubscribe?token=y", {
      operatorName: "運営",
      contact: "連絡先",
    });
    expect(subject).toBe(CONFIRMATION_SUBJECT);
  });
});

describe("再送ボタンの出し方", () => {
  it("待ち時間はサーバーの最短間隔と同じ。再送の回数は、1 日 3 通の上限から最初の 1 通を引いた数", () => {
    expect(RESEND_WAIT_MS).toBe(WAITLIST_LIMITS.resendMinIntervalMs);
    expect(RESEND_MAX_FROM_SCREEN).toBe(WAITLIST_LIMITS.maxConfirmationEmailsPerDay - 1);
  });

  it("60 秒たつまでは出さず、残り秒数を返す", () => {
    expect(resendAvailability({ elapsedMs: 0, resendCount: 0 })).toEqual({ kind: "waiting", secondsLeft: 60 });
    expect(resendAvailability({ elapsedMs: 59_001, resendCount: 0 })).toEqual({ kind: "waiting", secondsLeft: 1 });
  });

  it("60 秒たてば出す", () => {
    expect(resendAvailability({ elapsedMs: 60_000, resendCount: 0 })).toEqual({ kind: "ready" });
    expect(resendAvailability({ elapsedMs: 600_000, resendCount: 1 })).toEqual({ kind: "ready" });
  });

  it("再送が上限に達したら、時間がたっても出さない", () => {
    expect(resendAvailability({ elapsedMs: 600_000, resendCount: RESEND_MAX_FROM_SCREEN })).toEqual({ kind: "exhausted" });
  });
});
