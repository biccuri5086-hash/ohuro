import { describe, expect, it } from "vitest";
import {
  loginErrorMessage,
  looksLikeServiceRoleKey,
  normalizeEmail,
  normalizeOtpCode,
  readAppAuthEnv,
  secureStoreKey,
  splitForSecureStore,
} from "@/lib/app/auth";
import { normalizeDisplayName } from "@/lib/app/profile";

// アプリのログイン（Issue #137・D-038）の、画面に依存しない処理の検証

const jwt = (payload: object) =>
  ["e30", Buffer.from(JSON.stringify(payload)).toString("base64url"), "sig"].join(".");

describe("readAppAuthEnv（アプリに埋め込む Supabase の設定）", () => {
  const anon = jwt({ role: "anon" });

  it("https の URL と anon キーがそろえば使う", () => {
    expect(readAppAuthEnv({ EXPO_PUBLIC_SUPABASE_URL: "https://x.supabase.co/", EXPO_PUBLIC_SUPABASE_ANON_KEY: anon })).toEqual({
      supabaseUrl: "https://x.supabase.co",
      supabaseAnonKey: anon,
    });
  });

  it("足りない・http（ローカル以外）・おかしな URL は使わない", () => {
    expect(readAppAuthEnv({})).toBeNull();
    expect(readAppAuthEnv({ EXPO_PUBLIC_SUPABASE_URL: "http://x.supabase.co", EXPO_PUBLIC_SUPABASE_ANON_KEY: anon })).toBeNull();
    expect(readAppAuthEnv({ EXPO_PUBLIC_SUPABASE_URL: "not a url", EXPO_PUBLIC_SUPABASE_ANON_KEY: anon })).toBeNull();
  });

  it("ローカルの開発だけ http を許す", () => {
    for (const host of ["localhost", "127.0.0.1", "10.0.2.2"]) {
      expect(readAppAuthEnv({ EXPO_PUBLIC_SUPABASE_URL: `http://${host}:54321`, EXPO_PUBLIC_SUPABASE_ANON_KEY: anon })).not.toBeNull();
    }
  });

  it("秘密の鍵（service_role・secret キー）は使わない", () => {
    const url = "https://x.supabase.co";
    expect(readAppAuthEnv({ EXPO_PUBLIC_SUPABASE_URL: url, EXPO_PUBLIC_SUPABASE_ANON_KEY: jwt({ role: "service_role" }) })).toBeNull();
    expect(readAppAuthEnv({ EXPO_PUBLIC_SUPABASE_URL: url, EXPO_PUBLIC_SUPABASE_ANON_KEY: "sb_secret_abc" })).toBeNull();
    expect(looksLikeServiceRoleKey("sb_publishable_abc")).toBe(false);
    expect(looksLikeServiceRoleKey("a.%%%.b")).toBe(false);
  });
});

describe("normalizeEmail", () => {
  it("前後の空白を除き小文字にする", () => {
    expect(normalizeEmail("  User@Example.COM ")).toBe("user@example.com");
  });
  it("形がおかしい・長すぎる・文字列でないものは null", () => {
    for (const v of ["", "a@b", "no-at.example.com", "a b@example.com", `${"a".repeat(250)}@x.jp`, 123, null]) {
      expect(normalizeEmail(v), String(v)).toBeNull();
    }
  });
});

describe("normalizeOtpCode", () => {
  it("6 桁の数字にする（全角・空白・ハイフンを許す）", () => {
    expect(normalizeOtpCode("123456")).toBe("123456");
    expect(normalizeOtpCode("１２３ ４５６")).toBe("123456");
    expect(normalizeOtpCode("123-456")).toBe("123456");
  });
  it("6 桁にならないものは null", () => {
    for (const v of ["12345", "1234567", "12a456", "", undefined]) expect(normalizeOtpCode(v), String(v)).toBeNull();
  });
});

describe("loginErrorMessage", () => {
  it("エラーがなければ null", () => {
    expect(loginErrorMessage("send", null)).toBeNull();
  });
  it("送信の回数の上限は「時間をおいて」と出す", () => {
    expect(loginErrorMessage("send", { status: 429 })).toContain("時間をおいて");
    expect(loginErrorMessage("verify", { code: "over_request_rate_limit" })).toContain("時間をおいて");
  });
  it("アカウントの有無やエラーの中身を出さない", () => {
    const msg = loginErrorMessage("send", { status: 400, code: "user_not_found" })!;
    expect(msg).not.toMatch(/登録されていない|存在しない|user_not_found/);
    expect(loginErrorMessage("verify", { status: 403, code: "otp_expired" })).toContain("期限");
  });
});

describe("splitForSecureStore・secureStoreKey（ログイン状態の保存）", () => {
  it("決まった長さに切り、つなぐと元に戻る", () => {
    const value = "x".repeat(4000);
    const chunks = splitForSecureStore(value, 1800);
    expect(chunks.map((c) => c.length)).toEqual([1800, 1800, 400]);
    expect(chunks.join("")).toBe(value);
    expect(splitForSecureStore("")).toEqual([""]);
    expect(() => splitForSecureStore("a", 0)).toThrow();
  });
  it("キーは保存場所で使える文字だけにする", () => {
    expect(secureStoreKey("sb-abc-auth-token", 0)).toBe("sb-abc-auth-token.0");
    expect(secureStoreKey("a/b:c", "count")).toBe("a_b_c.count");
  });
});

describe("normalizeDisplayName（Web とアプリで共有）", () => {
  it("1〜20 文字に整える", () => {
    expect(normalizeDisplayName(" おふろ ")).toBe("おふろ");
    expect(normalizeDisplayName("")).toBeNull();
    expect(normalizeDisplayName("あ".repeat(21))).toBeNull();
  });
});
