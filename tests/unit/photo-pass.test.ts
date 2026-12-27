import { describe, expect, it } from "vitest";
import { formatEarnedCoins } from "@/lib/app/coins";
import { CLASSIFIER_VERSION } from "@/lib/photo-check/config";
import { parsePhotoPass, serializePhotoPass } from "@/lib/photo-check/passed";

const pass = { userId: "2f1c9d1e-0000-4000-8000-000000000001", day: "2026-12-27", model: CLASSIFIER_VERSION };

describe("写真チェックに通ったことの控え（Issue #284）", () => {
  it("書いたものを読める", () => {
    expect(parsePhotoPass(serializePhotoPass(pass), pass.userId, pass.day)).toEqual(pass);
  });
  it("別の人・別の日・壊れた値は使わない", () => {
    const raw = serializePhotoPass(pass);
    expect(parsePhotoPass(raw, "someone-else", pass.day)).toBeNull();
    expect(parsePhotoPass(raw, pass.userId, "2026-12-28")).toBeNull();
    for (const bad of [null, "", "a|b", `${raw}|1250`, `${pass.userId}|${pass.day}|`, `${pass.userId}|${pass.day}|モデル`]) {
      expect(parsePhotoPass(bad, pass.userId, pass.day)).toBeNull();
    }
  });
});

describe("もらったコインの表示", () => {
  it("撮影ボーナスがあれば、合計と内訳を出す", () => {
    expect(formatEarnedCoins(1000, 250)).toBe("1,250 コインもらいました（うち撮影ボーナス 250）。");
    expect(formatEarnedCoins(1000, null)).toBe("1,000 コインもらいました。");
    expect(formatEarnedCoins(null, null)).toContain("付いていません");
  });
});
