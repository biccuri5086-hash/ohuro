import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TOWEL_MIN_SCORE } from "@/lib/photo-check/config";
import {
  clopperPearsonLower,
  clopperPearsonUpper,
  EVAL_TARGET_PER_CATEGORY,
  runEvalBatch,
  summarizeEval,
  thresholdSweep,
  timingStats,
  toEvalCsv,
  toEvalRecord,
  type EvalCategory,
  type EvalRecord,
} from "@/lib/photo-check/eval";

function rec(category: EvalCategory, combinedScore: number, bathTowelScore = combinedScore, classifyMs = 10): EvalRecord {
  return { category, combinedScore, bathTowelScore, classifyMs };
}
function many(category: EvalCategory, passed: number, total: number): EvalRecord[] {
  return Array.from({ length: total }, (_, i) => rec(category, i < passed ? 0.9 : 0.01));
}

describe("Clopper-Pearson の片側の区間（G1-5_EVAL_PLAN.md 3 章の参考値）", () => {
  it("60 枚中 57 枚の認識率の下限は約 87.6%", () => {
    expect(clopperPearsonLower(57, 60)).toBeCloseTo(0.876, 2);
  });
  it("60 枚中 3 枚を通したときの誤って通す割合の上限は約 12.4%", () => {
    expect(clopperPearsonUpper(3, 60)).toBeCloseTo(0.124, 2);
  });
  it("端の値: 0 件なら下限 0、全件なら上限 1。全件の下限は alpha^(1/n)", () => {
    expect(clopperPearsonLower(0, 10)).toBe(0);
    expect(clopperPearsonUpper(10, 10)).toBe(1);
    expect(clopperPearsonLower(10, 10)).toBeCloseTo(Math.pow(0.05, 1 / 10), 6);
    expect(clopperPearsonUpper(0, 10)).toBeCloseTo(1 - Math.pow(0.05, 1 / 10), 6);
  });
  it("下限 ≤ 割合 ≤ 上限", () => {
    for (const [k, n] of [[1, 5], [30, 60], [59, 60], [2, 180]] as const) {
      expect(clopperPearsonLower(k, n)).toBeLessThanOrEqual(k / n);
      expect(clopperPearsonUpper(k, n)).toBeGreaterThanOrEqual(k / n);
    }
  });
  it("不正な件数は受け付けない", () => {
    expect(() => clopperPearsonLower(3, 0)).toThrow();
    expect(() => clopperPearsonUpper(5, 4)).toThrow();
    expect(() => clopperPearsonLower(1.5, 4)).toThrow();
  });
});

describe("区分ごとの集計（D-022・D-023・D-024）", () => {
  it("目標枚数の 60 枚で、57 枚以上の認識・3 枚以下の誤って通すなら目標を満たす", () => {
    const records = [...many("towel-patterned", 57, 60), ...many("towel-plain", 60, 60), ...many("not-towel", 3, 60)];
    const [patterned, plain, notTowel] = summarizeEval(records);
    expect(patterned).toMatchObject({ category: "towel-patterned", n: 60, passed: 57, meetsTarget: true, provisional: false });
    expect(patterned!.rate).toBeCloseTo(0.95, 6);
    expect(patterned!.bound).toBeCloseTo(0.876, 2);
    expect(plain).toMatchObject({ n: 60, passed: 60, meetsTarget: true });
    expect(notTowel).toMatchObject({ n: 60, passed: 3, meetsTarget: true });
    expect(notTowel!.bound).toBeCloseTo(0.124, 2);
  });

  it("56 枚の認識・4 枚の誤って通すなら目標を満たさない", () => {
    const [patterned, , notTowel] = summarizeEval([...many("towel-patterned", 56, 60), ...many("not-towel", 4, 60)]);
    expect(patterned!.meetsTarget).toBe(false);
    expect(notTowel!.meetsTarget).toBe(false);
  });

  it("目標枚数に満たない区分は「仮」、写真のない区分は値なし", () => {
    const [patterned, plain] = summarizeEval(many("towel-patterned", 5, 5));
    expect(patterned).toMatchObject({ n: 5, provisional: true, meetsTarget: true });
    expect(EVAL_TARGET_PER_CATEGORY).toBe(60);
    expect(plain).toMatchObject({ n: 0, passed: 0, rate: null, bound: null, meetsTarget: null, provisional: true });
  });

  it("合算と bath towel だけの判定を分けて数える（段階 1 の前後の比較）", () => {
    const records = [rec("towel-patterned", 0.3, 0.1), rec("towel-patterned", 0.25, 0.22)];
    expect(summarizeEval(records, 0.2, "combined")[0]!.passed).toBe(2);
    expect(summarizeEval(records, 0.2, "bathTowel")[0]!.passed).toBe(1);
  });

  it("しきい値はちょうどの値を「タオルらしい」に含める（試作の判定と同じ）", () => {
    expect(summarizeEval([rec("towel-plain", TOWEL_MIN_SCORE)])[1]!.passed).toBe(1);
  });
});

describe("しきい値を変えたときの割合（参考）", () => {
  it("しきい値ごとに区分の割合を返す", () => {
    const rows = thresholdSweep([rec("towel-plain", 0.12), rec("towel-plain", 0.35), rec("not-towel", 0.12)], "combined", [0.1, 0.2, 0.4]);
    expect(rows.map((r) => r.rates["towel-plain"])).toEqual([1, 0.5, 0]);
    expect(rows.map((r) => r.rates["not-towel"])).toEqual([1, 0, 0]);
    expect(rows[0]!.rates["towel-patterned"]).toBeNull();
  });
});

describe("判定の時間", () => {
  it("中央値・90 パーセンタイル・最大", () => {
    const records = [5, 1, 9, 3, 7, 2, 8, 4, 6, 10].map((ms) => rec("towel-plain", 0.5, 0.5, ms));
    expect(timingStats(records)).toEqual({ n: 10, medianMs: 5, p90Ms: 9, maxMs: 10 });
    expect(timingStats([])).toBeNull();
  });
});

describe("モデルの出力から評価用の数値を作る", () => {
  it("試作の画面と同じく、上位の候補から合算し、bath towel の実際の値も残す", () => {
    const all = [
      { categoryName: "quilt", score: 0.5 },
      { categoryName: "bath towel", score: 0.12 },
      { categoryName: "dishrag", score: 0.1 },
    ];
    const r = toEvalRecord("towel-patterned", all, 42);
    expect(r).toEqual({ category: "towel-patterned", bathTowelScore: 0.12, combinedScore: 0.22, classifyMs: 42 });
  });
});

describe("CSV には数値だけを入れる", () => {
  it("番号・区分・確からしさ・判定・時間の列で、画像やファイル名の列はない", () => {
    const csv = toEvalCsv([rec("towel-plain", 0.3, 0.1, 12), rec("not-towel", 0.05, 0.05, 9)], 0.2);
    const lines = csv.trim().split("\n");
    expect(lines[0]).toContain("threshold=0.2");
    expect(lines[1]).toBe("no,category,bath_towel_score,combined_score,passed_combined,passed_bath_towel_only,classify_ms");
    expect(lines[2]).toBe("1,towel-plain,0.1000,0.3000,1,0,12");
    expect(lines[3]).toBe("2,not-towel,0.0500,0.0500,0,0,9");
    expect(csv).not.toMatch(/name|file|jpg|png|base64/i);
  });
});

describe("一括処理の中止（画面を離れたら残りの写真を読まず、参照を手放す）", () => {
  it("中止しなければ全部を順に処理し、処理後は参照を残さない", async () => {
    const items: (string | undefined)[] = ["a", "b", "c"];
    const seen: string[] = [];
    const r = await runEvalBatch(items, () => false, async (x) => {
      seen.push(x);
    });
    expect(seen).toEqual(["a", "b", "c"]);
    expect(r).toEqual({ processed: 3, cancelled: false });
    expect(items).toHaveLength(0);
  });

  it("途中で中止すると、残りを処理せず、未処理の写真への参照も手放す", async () => {
    const items: (string | undefined)[] = ["a", "b", "c", "d"];
    const seen: string[] = [];
    let stop = false;
    const r = await runEvalBatch(items, () => stop, async (x) => {
      seen.push(x);
      // 処理中の写真は、処理の間すでに配列から外れている
      expect(items).not.toContain(x);
      if (x === "b") stop = true;
    });
    expect(seen).toEqual(["a", "b"]);
    expect(r).toEqual({ processed: 2, cancelled: true });
    expect(items).toHaveLength(0);
  });

  it("始める前に中止されていれば、1 枚も処理しない", async () => {
    const items: (string | undefined)[] = ["a"];
    let called = false;
    const r = await runEvalBatch(items, () => true, async () => {
      called = true;
    });
    expect(called).toBe(false);
    expect(r).toEqual({ processed: 0, cancelled: true });
    expect(items).toHaveLength(0);
  });

  it("処理が失敗しても参照を手放す", async () => {
    const items: (string | undefined)[] = ["a", "b"];
    await expect(
      runEvalBatch(items, () => false, async () => {
        throw new Error("x");
      }),
    ).rejects.toThrow("x");
    expect(items).toHaveLength(0);
  });

  it("画面は、離れたときに中止の印を立て、一括処理に中止の確認を渡す", () => {
    const component = readFileSync("src/components/lab/PhotoEval.tsx", "utf8");
    expect(component).toMatch(/unmountedRef\.current = true/);
    expect(component).toMatch(/runEvalBatch\(files, cancelled,/);
  });
});

describe("まとめて測る画面は画像を送らない・残さない", () => {
  const component = readFileSync("src/components/lab/PhotoEval.tsx", "utf8");
  it("通信・保存の API を使わない", () => {
    expect(component).not.toMatch(/\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|localStorage|sessionStorage|indexedDB/);
  });
  it("ファイル名を記録しない", () => {
    expect(component).not.toMatch(/file\.name|\.name\b/);
  });
});
