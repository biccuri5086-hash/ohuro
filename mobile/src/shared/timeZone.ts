import { DEFAULT_TIME_ZONE, normalizeTimeZone } from "../../../src/lib/app/bath";

/** 端末の時間帯の名前（例: Asia/Tokyo）。時刻そのものは送らない */
export function deviceTimeZone(): string {
  try {
    return normalizeTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}
