// Web（Next.js）と共有する、ログイン・プロフィール・入浴の記録・コインの表示の処理の入口（Issue #137・#138・#271・#284）。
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
export {
  BATH_HISTORY_LIMIT,
  DEFAULT_TIME_ZONE,
  computeDelayMinutes,
  findOpenRecord,
  formatDelay,
  formatPlannedTime,
  formatRecordTime,
  normalizeTimeZone,
  parsePlannedTime,
} from "../../../src/lib/app/bath";
export { formatCoinBalance, formatEarnedCoins, parseCoinAmount } from "../../../src/lib/app/coins";
// 台帳の理由の名前だけを使う（付与量は DB が決める。アプリには持ち込まない。#271）
export { COIN_REASON_BATH_FINISH, COIN_REASON_PHOTO_BONUS } from "../../../src/lib/game/coins";
