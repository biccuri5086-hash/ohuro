// プロフィールの入力の検証（Issue #118・#137。Web とアプリで共有する。画面・環境に依存しない）。DB の制約（1〜20 文字）と同じ規則
export const DISPLAY_NAME_MAX = 20;

/**
 * 入力欄の maxLength に使う上限。HTML の maxLength は UTF-16 の単位で数えるため、
 * 絵文字（1 文字 = 2 単位）だけでも 20 文字入るよう 2 倍にする。文字数の判定は displayNameLength で行う
 */
export const DISPLAY_NAME_INPUT_MAX_UNITS = DISPLAY_NAME_MAX * 2;

/** サーバー・DB（char_length）と同じ数え方（コードポイント単位）の文字数 */
export function displayNameLength(value: string): number {
  return [...value.normalize("NFC").trim()].length;
}

/** 表示名を整える。前後の空白を除き、制御文字を含むもの・空・長すぎるものは null */
export function normalizeDisplayName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.normalize("NFC").trim();
  if (name.length === 0) return null;
  if (displayNameLength(name) > DISPLAY_NAME_MAX) return null;
  if (/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/.test(name)) return null;
  return name;
}
