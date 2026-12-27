import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// アプリの写真チェック（Issue #136）の検査。
// ルートの Vitest からは mobile/ の TypeScript を読み込まず、ファイルの中身を文字列として確かめる（tests/mobile/shared.test.ts と同じ理由）。
// 流れ・前処理・後処理・回数の動作は tests/unit/photo-app-port.test.ts、書き出しにモデルが入ることは mobile の `npm run verify` で確かめる。
// 実機での動作（カメラ・推論・一時ファイルの削除）は、ここでは確かめられない。

const mobileDir = fileURLToPath(new URL("../../mobile/", import.meta.url));
const read = (rel: string) => readFileSync(join(mobileDir, rel), "utf8");
const stripComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

const photoDir = join(mobileDir, "src/photo");
const device = read("src/photo/device.ts");
const entry = read("src/photo/TowelPhotoEntry.tsx");
const store = read("src/photo/attempts-store.ts");
const bath = read("src/screens/BathScreen.tsx");
const passStore = read("src/photo/passed-store.ts");
const bonus = read("src/screens/usePhotoBonus.ts");
const flow = readFileSync("src/lib/photo-check/flow.ts", "utf8");

describe("写真を外に出さない・残さない", () => {
  const files = [
    ...readdirSync(photoDir).map((f) => join(photoDir, f)),
    ...["flow", "preprocess", "postprocess", "attempts", "passed"].map((f) => `src/lib/photo-check/${f}.ts`),
  ];

  it("撮影・判定のコードに、送信・ログ・ブラウザの保存・写真ライブラリの処理がない", () => {
    expect(files.length).toBeGreaterThanOrEqual(7);
    for (const file of files) {
      const code = stripComments(readFileSync(file, "utf8"));
      expect(code, file).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|axios/);
      expect(code, file).not.toMatch(/supabase/i);
      expect(code, file).not.toMatch(/\bconsole\b|captureException|Sentry/);
      expect(code, file).not.toMatch(/upload|createUploadTask|localStorage|AsyncStorage|MediaLibrary|launchImageLibrary/i);
    }
  });

  it("Base64・EXIF（位置情報など）を受け取らない", () => {
    expect(device).not.toMatch(/base64: true|exif: true|\.base64\b/);
    expect(device.match(/base64: false/g)?.length).toBe(2);
    expect(device).toContain("exif: false");
  });

  it("成功・失敗・例外のどれでも、finally で一時ファイルを消す（撮影・縮小の両方のフォルダ）", () => {
    expect(flow).toMatch(/\} finally \{[\s\S]*await device\.cleanUp\(\);\s*\}\s*\}\s*$/);
    expect(device).toContain('["ImagePicker", "ImageManipulator"]');
    expect(device).toMatch(/new Directory\(Paths\.cache, name\)/);
    expect(device).toMatch(/dir\.delete\(\)/);
  });

  it("前回の残りの後始末は、撮影の入口が出ないとき・ログインしていないときも行い、判定の途中のファイルは消さない", () => {
    const leftovers = read("src/photo/leftovers.ts");
    expect(bath).toContain("if (loaded && !canTakePhoto) void cleanUpLeftovers();");
    expect(read("App.tsx")).toContain("if (signedOut) void cleanUpLeftovers();");
    expect(entry).toContain("else await cleanUpLeftovers();");
    expect(leftovers).toContain("if (!checking) cleaning = cleaning.then(() => photoDevice.cleanUp());");
  });

  it("端末に残すのは、回数と、通ったことの控えだけ（SecureStore に書くのはそれぞれ 1 か所。写真・点数は書かない）", () => {
    expect(store.match(/setItemAsync\(/g)?.length).toBe(1);
    expect(store).toContain("setItemAsync(KEY, serializeAttempts(attempts), OPTIONS)");
    expect(passStore.match(/setItemAsync\(/g)?.length).toBe(1);
    expect(passStore).toContain("setItemAsync(KEY, serializePhotoPass(pass), OPTIONS)");
    for (const src of [device, entry, bath, bonus]) expect(src).not.toContain("SecureStore");
  });
});

describe("モデルの読み込み", () => {
  it("台帳のファイルを複製せずに同梱し、外の URL を書いていない", () => {
    const rel = /require\("([^"]+\.tflite)"\)/.exec(device)?.[1];
    expect(rel).toBeDefined();
    const file = resolve(photoDir, rel!);
    const ledger = JSON.parse(readFileSync("lab/assets.json", "utf8")).assets as { id: string; sha256?: string }[];
    const expected = ledger.find((a) => a.id === "efficientnet-lite0-int8")!.sha256;
    expect(createHash("sha256").update(readFileSync(file)).digest("hex")).toBe(expected);
    expect(existsSync(join(mobileDir, "assets/models"))).toBe(false);
    expect(stripComments(device)).not.toMatch(/["'`]https?:\/\//);
    // 配布するアプリで外から読むことになったら使わない
    expect(device).toMatch(/if \(!__DEV__ && \/\^https\?:\/i\.test\(asset\.uri\)\) return null;/);
  });

  it("Metro がモデルを同梱でき、書き出しの検査でハッシュを確かめる", () => {
    const metro = read("metro.config.js");
    expect(metro).toContain('path.resolve(__dirname, "../public/lab/models")');
    expect(metro).toContain('assetExts.push("tflite")');
    expect(JSON.parse(read("package.json")).scripts.verify).toContain("node scripts/check-export-assets.mjs");
  });

  it("端末の部品は使うときに読み込み、先に有無を確かめる（部品がないアプリで落とさない）", () => {
    for (const name of ["expo-image-picker", "expo-image-manipulator", "expo-file-system", "expo-asset", "react-native-fast-tflite", "react-native-nitro-modules", "jpeg-js"]) {
      expect(device, name).toContain(`await import("${name}")`);
      for (const src of [device, entry, store, bath]) expect(src, name).not.toMatch(new RegExp(`^import .*"${name}"`, "m"));
    }
    expect(device.indexOf("if (!hasNativeModules()) return null;")).toBeLessThan(device.indexOf('import("react-native-nitro-modules")'));
    expect(device.indexOf('hasHybridObject("TfliteModule")')).toBeLessThan(device.indexOf('import("react-native-fast-tflite")'));
  });
});

describe("画面", () => {
  it("開始ボタンが先で、撮影の状態で止まらない。入浴中・今日の入浴の後は入口を出さない", () => {
    expect(bath.indexOf('label="いまからおふろに入る"')).toBeLessThan(bath.indexOf("<TowelPhotoEntry"));
    expect(bath).toMatch(/const disabled = !loaded \|\| busy;/);
    expect(bath).toMatch(/const canTakePhoto = loaded && !openRecord && !records\.some\(/);
    expect(bath).toContain("{canTakePhoto && <TowelPhotoEntry");
  });

  it("画面を開いたまま日付（朝 4 時区切り）が変わったら、撮影の入口を作り直す（前の日の回数・結果を残さない）", () => {
    const day = read("src/photo/usePhotoDay.ts");
    expect(bath).toContain("const today = usePhotoDay();");
    expect(bath).toContain("r.bath_date === today");
    expect(bath).toContain("<TowelPhotoEntry key={today}");
    expect(day).toContain('if (state === "active") update();');
    expect(day).toContain("setInterval(update, CHECK_INTERVAL_MS)");
    expect(day).toContain("setDay(photoDay(Date.now()))");
  });

  it("任意であること・人物を撮らないこと・端末の中だけで確かめることを伝える", () => {
    expect(entry).toContain("タオルを撮る（なくても入浴できます）");
    expect(entry).toContain("人や体は写さないでください");
    expect(entry).toContain("外に送らず、確かめた後に消します");
    expect(entry).toContain("今日はボーナスなしで入ろう");
  });

  it("入浴の証明・コインの量・効果の断定・責める言い方を書かない（量は DB が決める）", () => {
    const code = stripComments(entry);
    for (const word of ["証明", "1.25", "250", "1,250", "失敗", "ダメ", "不合格", "必ず", "科学的"]) expect(code, word).not.toContain(word);
  });

  it("回数を増やすのは、判定が終わったときだけ", () => {
    expect(entry.match(/addAttempt\(/g)?.length).toBe(1);
    expect(entry).toMatch(/if \(outcome\.status === "judged"\) \{\s*attempts = addAttempt\(attempts\);/);
  });
});

describe("撮影ボーナス（#284）", () => {
  it("送るのは入浴の記録の ID とモデルの版だけ（写真・点数・量は送らない）", () => {
    expect([...bonus.matchAll(/\.rpc\((.*)\);/g)].map((m) => m[1])).toEqual(['"record_bath_photo_check", { p_record_id: recordId, p_model_version: pass.model }']);
    expect(bonus).not.toMatch(/\.from\(|towelScore|bathTowelScore|COIN_/);
    expect(bonus).toContain('if (judgement.verdict !== "towel") return;');
  });

  it("届いたときだけ控えを消し、届かなくても入浴の完了を止めない", () => {
    expect(bonus).toContain("if (!error) await clearPhotoPass();");
    expect(bonus).toContain("Promise.race([send(),");
    expect(stripComments(bonus)).not.toMatch(/throw /);
    expect(bath.indexOf("await photo.settle();")).toBeLessThan(bath.indexOf('"record_bath_finish"'));
    expect(bath.indexOf("await photo.settle();")).toBeGreaterThan(bath.indexOf("const finishBath"));
  });
});

describe("アプリの権限（app.json）", () => {
  const { expo } = JSON.parse(read("app.json"));
  const [, picker] = (expo.plugins as [string, Record<string, unknown>][]).find(([name]) => name === "expo-image-picker")!;

  it("カメラの説明は日本語で、タオルを撮ることと端末の中だけで確かめることを書く", () => {
    expect(picker.cameraPermission).toContain("タオル");
    expect(picker.cameraPermission).toContain("このスマホの中だけ");
  });

  it("写真ライブラリ・マイクの権限を付けない", () => {
    expect(picker.photosPermission).toBe(false);
    expect(picker.microphonePermission).toBe(false);
    for (const p of ["RECORD_AUDIO", "READ_EXTERNAL_STORAGE", "WRITE_EXTERNAL_STORAGE"]) {
      expect(expo.android.blockedPermissions).toContain(`android.permission.${p}`);
    }
  });

  it("追加した依存は版を固定している", () => {
    const deps = JSON.parse(read("package.json")).dependencies as Record<string, string>;
    for (const name of ["expo-asset", "expo-file-system", "expo-image-manipulator", "expo-image-picker", "jpeg-js", "react-native-fast-tflite", "react-native-nitro-modules"]) {
      expect(deps[name], name).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });
});
