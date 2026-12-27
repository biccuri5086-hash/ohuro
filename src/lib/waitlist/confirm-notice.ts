// 確認リンクの状態ごとの案内（Issue #283）。
// 確認ページ（/confirm。押す前）と結果ページ（/confirm/result。押した後）が、同じ文面を使うための唯一の定義。
import { CONFIRMATION_SUBJECT } from "./confirmation-mail";

export type ConfirmNotice = {
  title: string;
  /** 段落ごとの本文 */
  body: readonly string[];
  /**
   * 登録フォームへの入口。primary = 次にすることが「登録し直す」、
   * secondary = 先に試すことが別にあり、うまくいかないときだけ使う。なければ入口を出さない
   */
  signup?: "primary" | "secondary";
};

/** もう一度登録するときの説明。間隔と 1 日の上限があるため、必ず届くとは書かない */
const RE_REGISTER =
  "同じメールアドレスでもう一度登録すると、新しい確認メールをお送りします。短い間に何度も登録した場合は、送られないことがあります。そのときは、時間をおいてからお試しください。";

export const CONFIRM_NOTICES = {
  confirmed: {
    title: "事前登録が完了しました",
    body: [
      "ありがとうございます。おふろクエストの公開が決まったら、登録したメールアドレスにお知らせします。公開は2027年春ごろの予定です（変わる場合があります）。",
    ],
  },
  already_confirmed: {
    title: "この登録は確認済みです",
    body: ["すでに事前登録は完了しています。追加の手続きは必要ありません。"],
  },
  superseded: {
    title: "このリンクは古くなっています",
    body: [
      `使えるのは、いちばん新しい確認メールのリンクだけです。件名「${CONFIRMATION_SUBJECT}」のメールのうち、受信日時がいちばん新しいものを開いてください。`,
      `新しいメールが見つからないときは、迷惑メールフォルダもご確認ください。それでもないときは、${RE_REGISTER}`,
    ],
    signup: "secondary",
  },
  unsubscribed: {
    title: "メールの配信を停止しています",
    body: [
      "このリンクの登録は、配信停止の手続きがされているため、おふろクエストからのお知らせは届きません。",
      `お知らせをもう一度受け取りたいときは、登録し直してください。${RE_REGISTER}`,
    ],
    signup: "primary",
  },
  expired: {
    title: "確認リンクの有効期限が切れています",
    body: [`登録はまだ完了していません。${RE_REGISTER}`],
    signup: "primary",
  },
  // 形が違う・見つからない・開き方の問題（送信元の検査で断った）をまとめた案内
  invalid: {
    title: "確認できませんでした",
    body: [
      "リンクが途中で切れている可能性があります。確認メールの「確認ページを開く」ボタンを押すか、メールに書かれたリンクを最後までコピーして、ブラウザで開いてください。",
      `登録データを削除した場合も、リンクは使えなくなります。それでも開けないときは、もう一度登録できます。${RE_REGISTER}`,
    ],
    signup: "secondary",
  },
  error: {
    title: "一時的なエラーが発生しました",
    body: ["時間をおいて、もう一度メールのリンクを開いてください。"],
  },
} as const satisfies Record<string, ConfirmNotice>;

export type ConfirmNoticeKey = keyof typeof CONFIRM_NOTICES;

/**
 * 結果ページの URL の status を、決めた一覧の値だけに絞る。
 * URL は誰でも書き換えられるため、一覧にない値（`__proto__` などの組み込みの名前を含む）は invalid として扱う。
 */
export function toConfirmNoticeKey(value: unknown): ConfirmNoticeKey {
  return typeof value === "string" && Object.hasOwn(CONFIRM_NOTICES, value) ? (value as ConfirmNoticeKey) : "invalid";
}
