import "server-only";

/**
 * 事前登録の「理由別の件数」を、構造化したログ 1 行として残す（Issue #272 A-2・A-3）。
 *
 * - 書き出すのは、下の型で決めた固定の語（metric と reason と source）だけ。メールアドレス・トークン・IP・
 *   端末情報・自由な文字列は、型の上でも渡せない（テストで出力の形も確かめる）。
 * - データベースには書かない（events テーブルの名前の制約を変えるマイグレーションが要るため）。
 *   件数は、ログ（Vercel の Runtime Logs など）を `[waitlist:metric]` で検索して数える。
 *   ログの保持期間は短い（確認できた範囲は数日）ため、長期の集計には使わない。
 * - 記録の失敗は、利用者への応答に影響させない。
 */

/** フォーム送信（POST /api/waitlist）の結果。form_submit と signup_created のずれの理由を数える */
export const REGISTER_REASONS = [
  // 受け付けた（応答はどれも同じ。内訳だけがログに残る）
  "created", // 新しいアドレス。確認メールを送った
  "resent", // 未確認のアドレスへ、確認メールを再送した
  "resent_after_unsubscribe", // 配信停止後の再登録で、確認メールを送った
  "resend_throttled", // 最短間隔（60 秒）または 1 日の上限（3 通）のため、送らなかった
  "already_confirmed", // 確認済みのため、送らなかった
  "email_send_failed", // 仮登録は保存したが、メール送信が失敗した
  // 受け付けなかった
  "bot_honeypot", // Bot 判定（人には見えない入力欄に値があった）
  "bot_too_fast", // Bot 判定（フォーム表示から送信までが短すぎた）
  "invalid_email",
  "consent_required",
  "rate_limited",
  // API の入口で拒否した（本文を読む前）
  "forbidden_origin",
  "unsupported_media_type",
  "payload_too_large",
  "bad_request",
  "unavailable", // 環境変数などの設定不備（503）
  "server_error",
] as const;
export type RegisterReason = (typeof REGISTER_REASONS)[number];

/** 確認ボタン（POST /api/waitlist/confirm）の結果 */
export const CONFIRM_REASONS = [
  "confirmed",
  "already_confirmed",
  "expired",
  "invalid_malformed", // トークンの形が正しくない・空
  "invalid_not_found", // 該当するトークンがない
  "invalid_superseded", // 使用済み（再送・再登録で無効化された古いリンク）で、確認は完了していない
  "unsubscribed", // 使用済みで、いまは配信停止中（Issue #283）
  "forbidden_origin",
  "error",
] as const;
export type ConfirmReason = (typeof CONFIRM_REASONS)[number];

/**
 * 確認ページ（GET /confirm）の表示。開いたが押していない人と、開いていない人を見分ける材料。
 * メールの自動チェック（リンクの事前読み込み）による表示も数えに入る（人の表示とは区別できない）。
 */
export const CONFIRM_PAGE_REASONS = [
  "token_usable", // 有効な確認リンクで表示された
  // 使えないリンク（確認ボタンは出さず、状態ごとの案内を出す。Issue #283）
  "token_already_confirmed", // 確認済み
  "token_superseded", // 再送・再登録で無効になった古いリンク
  "token_unsubscribed", // 配信停止中
  "token_expired", // 期限切れ
  "token_not_found", // 該当するトークンがない（登録データの削除後を含む）
  "token_malformed", // トークンがない・形が正しくない
  "lookup_error",
] as const;
export type ConfirmPageReason = (typeof CONFIRM_PAGE_REASONS)[number];

/** 登録の経路。再送ボタンからの送信か、フォームからの最初の送信か */
export type RegisterSource = "form" | "resend_button";

export type WaitlistMetric =
  | { metric: "register_result"; reason: RegisterReason; source?: RegisterSource }
  | { metric: "confirm_result"; reason: ConfirmReason }
  | { metric: "confirm_page_view"; reason: ConfirmPageReason };

export const METRIC_LOG_PREFIX = "[waitlist:metric]";

/** 理由別の件数を 1 行で記録する。例外は外へ出さない */
export function logWaitlistMetric(entry: WaitlistMetric, log: (line: string) => void = console.info): void {
  try {
    // 型の外から余計なキーが紛れ込まないよう、決めたキーだけを取り出して書く
    const safe: Record<string, string> = { metric: entry.metric, reason: entry.reason };
    if (entry.metric === "register_result" && entry.source) safe.source = entry.source;
    log(`${METRIC_LOG_PREFIX} ${JSON.stringify(safe)}`);
  } catch {
    // 記録の失敗は無視する
  }
}
