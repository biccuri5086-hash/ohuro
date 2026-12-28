import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  addAttempt,
  attemptsLeft,
  parseAttempts,
  PHOTO_MAX_ATTEMPTS_PER_DAY,
  photoDay,
  serializeAttempts,
} from "@/lib/photo-check/attempts";
import { CLASSIFIER_VERSION, TOWEL_LABELS } from "@/lib/photo-check/config";
import { runPhotoCheck, type PhotoDevice, type TowelModel } from "@/lib/photo-check/flow";
import { CLASSIFIER_LABELS } from "@/lib/photo-check/labels.generated";
import { judgeModelOutput, toCategories } from "@/lib/photo-check/postprocess";
import { MODEL_INPUT_SIZE, toModelInput } from "@/lib/photo-check/preprocess";
import { MODEL_FILE, OUTPUT_FILE, readModelLabels, renderLabels } from "../../scripts/lab/generate-photo-labels.mjs";
import parity from "../fixtures/photo-app-parity.json";
import { drawPattern, PATTERNS } from "../fixtures/photo-patterns";

// アプリの写真チェック（Issue #136）の、端末に依存しない部分。
// 期待値（tests/fixtures/photo-app-parity.json）は、Web 版（MediaPipe）を実際に動かして取ったもの。
// MediaPipe との一致をその場で確かめるテストは tests/e2e/photo-app-parity.spec.ts。

const outputOf = (c: (typeof parity.cases)[number]) => new Uint8Array(Buffer.from(c.tfliteOutput, "base64"));

describe("前処理（写真の画素 → モデルの入力）", () => {
  it.each(PATTERNS)("$name: MediaPipe に入った値と同じ", (pattern) => {
    const input = toModelInput(drawPattern(pattern), pattern.width, pattern.height);
    expect(input.length).toBe(MODEL_INPUT_SIZE * MODEL_INPUT_SIZE * 3);
    const expected = parity.cases.find((c) => c.name === pattern.name)!.inputSha256;
    expect(createHash("sha256").update(input).digest("hex")).toBe(expected);
  });

  it("1 色の画像はその色のまま（透明度は使わない）", () => {
    const pixels = Array.from({ length: 3 * 2 }, () => [10, 200, 255, 0]).flat();
    const input = toModelInput(pixels, 3, 2);
    expect([...input.slice(0, 3), ...input.slice(-3)]).toEqual([10, 200, 255, 10, 200, 255]);
  });

  it("大きさと画素の数が合わない入力は止める", () => {
    expect(() => toModelInput(new Uint8Array(16), 2, 3)).toThrow();
    expect(() => toModelInput(new Uint8Array(0), 0, 0)).toThrow();
    expect(() => toModelInput(new Uint8Array(6), 1.5, 1)).toThrow();
  });
});

describe("ラベルとモデル", () => {
  it("ラベルは、モデルのファイルに埋め込まれたものと順番まで同じ", () => {
    const labels = readModelLabels(readFileSync(MODEL_FILE));
    expect(labels).toHaveLength(1000);
    expect(CLASSIFIER_LABELS).toEqual(labels);
    expect(readFileSync(OUTPUT_FILE, "utf8")).toBe(renderLabels(labels));
  });

  it("判定に合算するラベルは、どれもモデルにある", () => {
    for (const label of TOWEL_LABELS) expect(CLASSIFIER_LABELS).toContain(label);
    expect(CLASSIFIER_LABELS[434]).toBe("bath towel");
  });

  it("モデルのファイルと版の名前は台帳（lab/assets.json）と一致する", () => {
    const ledger = JSON.parse(readFileSync("lab/assets.json", "utf8")).assets as { id: string; file?: string; sha256?: string }[];
    const entry = ledger.find((a) => a.id === CLASSIFIER_VERSION)!;
    expect(entry.file).toBe(MODEL_FILE);
    expect(createHash("sha256").update(readFileSync(MODEL_FILE)).digest("hex")).toBe(entry.sha256);
  });
});

describe("後処理（モデルの出力 → 判定）", () => {
  it.each(parity.cases)("$name: Web 版と同じ点数・同じ判定", (c) => {
    const output = outputOf(c);
    const scores = toCategories(output);
    for (const [label, score] of c.webTop as [string, number][]) {
      expect(scores.some((s) => s.categoryName === label && s.score === score), label).toBe(true);
    }
    const j = judgeModelOutput(output);
    expect(j).toEqual({
      verdict: c.webTowelScore >= 0.2 ? "towel" : "not-sure",
      towelScore: c.webTowelScore,
      bathTowelScore: c.webBathTowelScore,
      model: CLASSIFIER_VERSION,
    });
  });

  it("期待値には、通る例と通らない例の両方がある", () => {
    expect(new Set(parity.cases.map((c) => judgeModelOutput(outputOf(c)).verdict))).toEqual(new Set(["towel", "not-sure"]));
  });

  it("出力の数がラベルと合わないときは止める", () => {
    expect(() => judgeModelOutput(new Uint8Array(999))).toThrow();
  });
});

describe("判定の回数（1 日 3 回まで【仮】。日本時間の朝 4 時区切り）", () => {
  it("日付は日本時間の朝 4 時で変わる（DB の public.bath_day と同じ区切り）", () => {
    expect(photoDay(Date.parse("2026-12-27T03:59:59+09:00"))).toBe("2026-12-26");
    expect(photoDay(Date.parse("2026-12-27T04:00:00+09:00"))).toBe("2026-12-27");
    expect(photoDay(Date.parse("2027-01-01T00:30:00+09:00"))).toBe("2026-12-31");
  });

  it("3 回で終わり、次の日はまた 3 回", () => {
    let a = parseAttempts(null, "2026-12-27");
    expect(attemptsLeft(a)).toBe(PHOTO_MAX_ATTEMPTS_PER_DAY);
    for (let i = 0; i < 4; i++) a = addAttempt(parseAttempts(serializeAttempts(a), "2026-12-27"));
    expect(attemptsLeft(a)).toBe(0);
    expect(attemptsLeft(parseAttempts(serializeAttempts(a), "2026-12-28"))).toBe(3);
  });

  it("壊れた値は 0 回として扱う", () => {
    for (const raw of ["", "x", "2026-12-27", "2026-12-27:-1", "2026-12-27:1.5"]) {
      expect(parseAttempts(raw, "2026-12-27").count).toBe(0);
    }
  });

  it("残すのは日付と回数だけ", () => {
    expect(serializeAttempts({ day: "2026-12-27", count: 2 })).toBe("2026-12-27:2");
  });
});

describe("撮影から判定までの流れ", () => {
  const towel = outputOf(parity.cases.find((c) => c.name === "towel-art.webp")!);
  type Photo = { uri: string };
  const photo: Photo = { uri: "file:///cache/secret.jpg" };

  function setup(over: Partial<PhotoDevice<Photo>> = {}, model: Partial<TowelModel> = {}) {
    const dispose = vi.fn();
    const device = {
      loadModel: vi.fn(async (): Promise<TowelModel | null> => ({ run: async () => towel, dispose, ...model })),
      askCamera: vi.fn(async () => true),
      capture: vi.fn(async (): Promise<Photo | null> => photo),
      readPixels: vi.fn(async () => ({ data: new Uint8Array(4 * 4 * 4), width: 4, height: 4 })),
      cleanUp: vi.fn(async () => undefined),
      ...over,
    };
    return { device, dispose };
  }
  const fail = async () => {
    throw new Error(photo.uri);
  };

  it("通ったら判定結果とモデルの版だけを返し、モデルを解放して一時ファイルを消す", async () => {
    const { device, dispose } = setup();
    const onJudging = vi.fn();
    const outcome = await runPhotoCheck(device, { onJudging });
    expect(outcome).toMatchObject({ status: "judged", judgement: { verdict: "towel", model: CLASSIFIER_VERSION } });
    expect(JSON.stringify(outcome)).not.toContain("file:");
    expect(onJudging).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();
    expect(device.cleanUp).toHaveBeenCalledOnce();
  });

  it.each([
    ["モデルの読み込み", { loadModel: fail }, {}],
    ["許可の確認", { askCamera: fail }, {}],
    ["撮影", { capture: fail }, {}],
    ["縮小・読み取り", { readPixels: fail }, {}],
    ["推論", {}, { run: fail }],
    ["出力の形の違い", {}, { run: async () => new Uint8Array(3) }],
  ])("%s で失敗しても一時ファイルを消し、「判定できなかった」として返す（回数を減らさない）", async (_name, over, model) => {
    const { device } = setup(over as Partial<PhotoDevice<Photo>>, model as Partial<TowelModel>);
    const outcome = await runPhotoCheck(device);
    expect(outcome).toEqual({ status: "unavailable", reason: "failed" });
    expect(device.cleanUp).toHaveBeenCalledOnce();
  });

  it("モデルの解放で失敗しても、一時ファイルは消す", async () => {
    const { device } = setup({}, {
      dispose: () => {
        throw new Error("dispose");
      },
    });
    expect((await runPhotoCheck(device)).status).toBe("judged");
    expect(device.cleanUp).toHaveBeenCalledOnce();
  });

  it("モデルが使えないときはカメラを開かない", async () => {
    const { device } = setup({ loadModel: async () => null });
    expect(await runPhotoCheck(device)).toEqual({ status: "unavailable", reason: "unsupported" });
    expect(device.askCamera).not.toHaveBeenCalled();
    expect(device.capture).not.toHaveBeenCalled();
    expect(device.cleanUp).toHaveBeenCalledOnce();
  });

  it("許可がないとき・撮影をやめたときも、判定せずに片付ける", async () => {
    const denied = setup({ askCamera: async () => false });
    expect(await runPhotoCheck(denied.device)).toEqual({ status: "unavailable", reason: "permission" });
    expect(denied.device.capture).not.toHaveBeenCalled();
    expect(denied.dispose).toHaveBeenCalledOnce();
    const canceled = setup({ capture: async () => null });
    expect(await runPhotoCheck(canceled.device)).toEqual({ status: "canceled" });
    expect(canceled.device.readPixels).not.toHaveBeenCalled();
    expect(canceled.device.cleanUp).toHaveBeenCalledOnce();
  });

  it("アプリが終了した後に受け取った写真は、撮り直さずに判定する", async () => {
    const { device } = setup();
    expect((await runPhotoCheck(device, { resumed: photo })).status).toBe("judged");
    expect(device.capture).not.toHaveBeenCalled();
    expect(device.readPixels).toHaveBeenCalledWith(photo);
    expect(device.cleanUp).toHaveBeenCalledOnce();
  });
});
