// Web（Next.js）と共有する、ログイン・プロフィールの処理の入口（Issue #137）。
// 中身は ../../../src/lib/app にある 1 つだけを使い、アプリ側にコピーしない。
export {
  loginErrorMessage,
  normalizeEmail,
  normalizeOtpCode,
  readAppAuthEnv,
  secureStoreKey,
  splitForSecureStore,
  type AppAuthEnv,
} from "../../../src/lib/app/auth";
export { DISPLAY_NAME_MAX, displayNameLength, normalizeDisplayName } from "../../../src/lib/app/profile";
