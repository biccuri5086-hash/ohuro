// 確認メールについて、登録直後の画面（ブラウザ）とメール本文（サーバー）の両方が使う表示用の値。
// 件名の定義をここ 1 か所にして、画面の案内とメールの実物がずれないようにする。

/** 確認メールの件名 */
export const CONFIRMATION_SUBJECT = "【おふろクエスト】事前登録の確認をお願いします";

/** 登録直後の画面に出す送信元の表示（EMAIL_FROM から取り出す。秘密情報ではなく、受信者に見える値） */
export type SenderDisplay = { name?: string; address: string };

const ADDRESS_PATTERN = /^[^\s<>@"]+@[^\s<>@"]+\.[^\s<>@"]+$/;

/**
 * EMAIL_FROM（`表示名 <address>` または `address`）を、画面の表示用に分解する。
 * 解釈できないときは null（画面では送信元の行を出さない）。
 */
export function parseSenderDisplay(from: string | undefined): SenderDisplay | null {
  if (!from) return null;
  const trimmed = from.trim();
  const angle = /^(.*)<([^<>]+)>\s*$/.exec(trimmed);
  if (angle) {
    const address = angle[2]!.trim();
    if (!ADDRESS_PATTERN.test(address)) return null;
    const name = angle[1]!.trim().replace(/^"(.*)"$/, "$1").trim();
    return name ? { name, address } : { address };
  }
  return ADDRESS_PATTERN.test(trimmed) ? { address: trimmed } : null;
}

/** 画面に出す送信元の 1 行（表示名があれば「表示名 <アドレス>」） */
export function formatSenderDisplay(sender: SenderDisplay): string {
  return sender.name ? `${sender.name} <${sender.address}>` : sender.address;
}

/** 応答の本文から取り出した値を、画面に出してよい形に検査する（型が違えば null） */
export function readSenderDisplay(value: unknown): SenderDisplay | null {
  if (!value || typeof value !== "object") return null;
  const { name, address } = value as { name?: unknown; address?: unknown };
  if (typeof address !== "string" || !ADDRESS_PATTERN.test(address) || address.length > 254) return null;
  if (name === undefined) return { address };
  if (typeof name !== "string" || name.length > 100) return null;
  return name ? { name, address } : { address };
}

// ----- 再送ボタン（登録直後の画面） -----
// サーバーの再送の仕組み（src/server/waitlist/config.ts）に合わせた画面側の目安。上限そのものはサーバーが決める。
/** 再送ボタンを出すまでの待ち時間（サーバーの最短間隔 resendMinIntervalMs = 60 秒と同じ） */
export const RESEND_WAIT_MS = 60 * 1000;
/** 画面から再送できる回数（最初の 1 通を含めて 1 日 3 通までのため、再送は 2 回まで） */
export const RESEND_MAX_FROM_SCREEN = 2;

export type ResendAvailability =
  | { kind: "waiting"; secondsLeft: number }
  | { kind: "ready" }
  | { kind: "exhausted" };

/** 待ち時間の起点（最初の送信、または直前の再送）からの経過で、再送ボタンの状態を決める */
export function resendAvailability(input: { elapsedMs: number; resendCount: number }): ResendAvailability {
  if (input.resendCount >= RESEND_MAX_FROM_SCREEN) return { kind: "exhausted" };
  const left = RESEND_WAIT_MS - input.elapsedMs;
  if (left > 0) return { kind: "waiting", secondsLeft: Math.ceil(left / 1000) };
  return { kind: "ready" };
}
