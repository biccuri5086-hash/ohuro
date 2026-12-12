// 入浴の記録（Issue #119）の入力の検証と、遅延時間の計算・表示の単体テスト
import { describe, expect, it } from "vitest";
import {
  DEFAULT_TIME_ZONE,
  computeDelayMinutes,
  formatDelay,
  formatPlannedTime,
  formatRecordTime,
  isValidTimeZone,
  normalizeTimeZone,
  parsePlannedTime,
} from "@/lib/app/bath";

describe("computeDelayMinutes（入浴開始遅延時間 = 開始 − 予定）", () => {
  it("予定より後の開始は正の値（分）", () => {
    expect(computeDelayMinutes("2026-12-11T12:00:00Z", "2026-12-11T12:15:00Z")).toBe(15);
  });

  it("予定より前の開始は負の値", () => {
    expect(computeDelayMinutes("2026-12-11T12:00:00Z", "2026-12-11T11:50:00Z")).toBe(-10);
  });

  it("予定ちょうどは 0（-0 にしない）", () => {
    expect(Object.is(computeDelayMinutes("2026-12-11T12:00:00Z", "2026-12-11T12:00:00Z"), 0)).toBe(true);
    expect(Object.is(computeDelayMinutes("2026-12-11T12:00:00Z", "2026-12-11T11:59:30Z"), 0)).toBe(true);
  });

  it("1 分未満の端数は 0 に近い側へ切り捨てる", () => {
    expect(computeDelayMinutes("2026-12-11T12:00:00Z", "2026-12-11T12:00:59Z")).toBe(0);
    expect(computeDelayMinutes("2026-12-11T12:00:00Z", "2026-12-11T12:01:01Z")).toBe(1);
    expect(computeDelayMinutes("2026-12-11T12:00:00Z", "2026-12-11T11:58:59Z")).toBe(-1);
  });

  it("日付をまたいでも差で計算する（予定 23:50・開始 翌 0:20 は 30 分）", () => {
    expect(computeDelayMinutes("2026-12-11T14:50:00Z", "2026-12-11T15:20:00Z")).toBe(30);
  });

  it("Date でも文字列でも同じ結果", () => {
    expect(computeDelayMinutes(new Date("2026-12-11T12:00:00Z"), new Date("2026-12-11T12:30:00Z"))).toBe(30);
  });

  it("予定がない・時刻が読めないときは null", () => {
    expect(computeDelayMinutes(null, "2026-12-11T12:00:00Z")).toBeNull();
    expect(computeDelayMinutes(undefined, "2026-12-11T12:00:00Z")).toBeNull();
    expect(computeDelayMinutes("not a date", "2026-12-11T12:00:00Z")).toBeNull();
  });
});

describe("formatDelay", () => {
  it("責める言い方をしない", () => {
    expect(formatDelay(null)).toBe("予定なし");
    expect(formatDelay(0)).toBe("予定どおり");
    expect(formatDelay(12)).toBe("予定から 12 分後");
    expect(formatDelay(-5)).toBe("予定の 5 分前");
    for (const m of [-30, 0, 1, 90]) expect(formatDelay(m)).not.toMatch(/遅刻|遅れ|ダメ|失敗/);
  });
});

describe("parsePlannedTime", () => {
  it("HH:MM（24 時間）だけを受け付ける", () => {
    expect(parsePlannedTime("21:30")).toBe("21:30");
    expect(parsePlannedTime(" 07:05 ")).toBe("07:05");
    expect(parsePlannedTime("00:00")).toBe("00:00");
    expect(parsePlannedTime("23:59")).toBe("23:59");
  });

  it("不正な値は null", () => {
    for (const v of ["24:00", "7:05", "21:60", "21:30:00", "", "abc", null, undefined, 2130]) {
      expect(parsePlannedTime(v)).toBeNull();
    }
  });
});

describe("時間帯の検証", () => {
  it("IANA の名前を受け付ける", () => {
    expect(isValidTimeZone("Asia/Tokyo")).toBe(true);
    expect(isValidTimeZone("Etc/GMT-9")).toBe(true);
    expect(isValidTimeZone("UTC")).toBe(true);
  });

  it("不正な値は拒否し、既定値（Asia/Tokyo）にする", () => {
    for (const v of ["", "Mars/Olympus", "Asia/Tokyo; drop table", "../etc", 123, null, "a".repeat(65)]) {
      expect(isValidTimeZone(v)).toBe(false);
      expect(normalizeTimeZone(v)).toBe(DEFAULT_TIME_ZONE);
    }
  });
});

describe("表示用の時刻", () => {
  it("DB の time 型を HH:MM にする", () => {
    expect(formatPlannedTime("21:30:00")).toBe("21:30");
    expect(formatPlannedTime(null)).toBeNull();
    expect(formatPlannedTime("bad")).toBeNull();
  });

  it("記録の時刻を、記録した時間帯で表示する", () => {
    expect(formatRecordTime("2026-12-11T12:05:00Z", "Asia/Tokyo")).toBe("12/11 21:05");
    expect(formatRecordTime("2026-12-11T15:05:00Z", "Asia/Tokyo")).toBe("12/12 00:05");
    expect(formatRecordTime(null, "Asia/Tokyo")).toBeNull();
  });
});
