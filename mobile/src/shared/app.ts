// Web（Next.js）と共有する、ログイン・プロフィール・入浴の記録・コインの表示・お湯わらし・家具のお店・レベルのごほうび・好感度の処理の入口（Issue #137・#138・#271・#284・#288・#300・#318・#334・#346）。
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
export { earnedCoinsMessageFromLedger, formatCoins, parseCoinValue } from "../../../src/lib/app/coins";
export { earnedLevelRewardMessage, parsePlayerLevel, playerLevelText, type PlayerLevel } from "../../../src/lib/app/level";
export {
  buyMaterial,
  cannotBuyMaterialReason,
  materialConfirmText,
  materialShopItems,
  newMaterialAttempt,
  remainingText,
  unresolvedMaterialText,
  weekdaysText,
  type MaterialAttempt,
  type MaterialShopItem,
  type MaterialShopState,
} from "../../../src/lib/app/materials";
export {
  awakeningText,
  breakMilestone,
  earnedExpMessage,
  milestoneCostView,
  ownedMaterials,
  ownedMaterialsText,
  partySelectionView,
  petGrowthView,
  petName,
  saveParty,
  singleFlight,
  togglePartyMember,
  type Pet,
  type PetsState,
} from "../../../src/lib/app/pets";
export {
  buyFurniture,
  cannotBuyReason,
  isUnresolved,
  newPurchaseAttempt,
  purchaseConfirmText,
  shopItems,
  unresolvedText,
  type PurchaseAttempt,
  type ShopItem,
  type ShopState,
} from "../../../src/lib/app/furniture";
export {
  affectionStageView,
  buddyText,
  callNameLength,
  callNameLineText,
  levelCapText,
  parseAffectionRewards,
  parseAffectionState,
  parseCallName,
  saveBuddy,
  saveCallName,
  titleText,
  TOUCH_GUIDE_TEXT,
  TOUCH_HEART_DURATION_MS,
  touchCoinGuideText,
  touchGuideText,
  touchPet,
  unlocksText,
  UNLOCKS_NOTE_TEXT,
  type AffectionReward,
  type AffectionState,
} from "../../../src/lib/app/affection";
export { CALL_NAME_MAX_LENGTH } from "../../../src/lib/game/affection";
