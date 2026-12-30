// Web と共有する、ごほうびの表示（時間通りボーナス・月のスタンプカード）の入口（Issue #344・D-337-1・D-337-2）。
// 中身は ../../../src/lib/app/rewards.ts にある 1 つだけを使い、アプリ側にコピーしない。
// （./app.ts は別の PR と重なるため、この入口は別のファイルに分けた）
export {
  REWARD_TEXT,
  monthlyStampLines,
  onTimeBonusMessageFromLedger,
  parseMonthlyStampCard,
  type MonthlyStampCard,
} from "../../../src/lib/app/rewards";
