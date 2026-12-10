// プロフィールの入力の検証（Issue #118）。DB の制約（1〜20 文字）と同じ規則
export const DISPLAY_NAME_MAX = 20;

/** 表示名を整える。前後の空白を除き、制御文字を含むもの・空・長すぎるものは null */
export function normalizeDisplayName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.normalize("NFC").trim();
  if (name.length === 0) return null;
  if ([...name].length > DISPLAY_NAME_MAX) return null;
  if (/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/.test(name)) return null;
  return name;
}
