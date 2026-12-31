// LP 計測イベントの定義（クライアント・サーバー共通）。定義の説明は EXPERIMENT_PLAN.md 4章。
// scroll_50: ページの 50% までスクロールした / cta_click: ヒーローの登録ボタンを押した / form_start: メール欄に最初の入力をした
export const CLIENT_EVENT_NAMES = ["lp_view", "scroll_50", "cta_click", "form_view", "form_start", "form_submit"] as const;
export type ClientEventName = (typeof CLIENT_EVENT_NAMES)[number];

export function isClientEventName(v: unknown): v is ClientEventName {
  return typeof v === "string" && (CLIENT_EVENT_NAMES as readonly string[]).includes(v);
}

export function isValidSessionId(v: unknown): v is string {
  return typeof v === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(v);
}

/**
 * DB（waitlist.events）の名前の制約に載せないイベント（Issue #273）。
 * 受け取っても DB には保存せず、個人情報を含まない構造化ログ 1 行だけを残す（参考値。Gate 0 の判定には使わない）。
 * DB に保存するにはマイグレーションが要るため、この Issue では行わない。
 * line_click: LP の「LINE で友だち追加」ボタンを押した
 * x_click: LP の「X でフォローする」リンクを押した（Issue #278）
 */
export const LOG_ONLY_EVENT_NAMES = ["line_click", "x_click"] as const;
export type LogOnlyEventName = (typeof LOG_ONLY_EVENT_NAMES)[number];

export function isLogOnlyEventName(v: unknown): v is LogOnlyEventName {
  return typeof v === "string" && (LOG_ONLY_EVENT_NAMES as readonly string[]).includes(v);
}

/** ブラウザの計測関数 track() に渡せるイベント名 */
export type TrackableEventName = ClientEventName | LogOnlyEventName;
