// タオルの写真の、端末の処理（カメラ・一時ファイル・モデル。Issue #136）。流れと計算は src/lib/photo-check を共有する。
//  - 写真は端末の中だけで扱う。外に送らず、残さない。ログにも書かない（PHOTO-4〜7・DATA_HANDLING.md 3 章）
//  - 端末の部品は、使うときに初めて読み込む。react-native-fast-tflite は Expo Go では動かず、部品のない古い開発用ビルドもあるため、
//    先に部品の有無を確かめる（ないまま読み込むと、React Native が致命的なエラーとして扱い、アプリ全体が落ちることがある）
import { requireOptionalNativeModule } from "expo";
import { Platform, TurboModuleRegistry } from "react-native";
import { MAX_SIDE, MODEL_INPUT_SIZE, type PhotoDevice, type TowelModel } from "../shared/photo-check";

/** 判定する写真（一時ファイルの場所と、撮ったときの大きさ） */
export type CapturedPhoto = { uri: string; width: number; height: number };

/** expo-image-picker・expo-image-manipulator が一時ファイルを置くフォルダ（どちらもキャッシュの中） */
const TEMP_DIRECTORIES = ["ImagePicker", "ImageManipulator"] as const;
/** 縮小の前に読み込む大きさの上限（大きな写真をそのままメモリに広げないため） */
const DECODE_MAX_SIDE = 2048;

const EXPO_MODULES = ["ExponentImagePicker", "ExpoImageManipulator", "FileSystem", "ExpoAsset"] as const;

function hasNativeModules(): boolean {
  // Android 9 以前は、カメラを開くのに写真などのファイルへの権限も要る（expo-image-picker）。その権限は求めないので、使えない扱いにする
  if (Platform.OS === "android" && Number(Platform.Version) < 29) return false;
  return EXPO_MODULES.every((name) => requireOptionalNativeModule(name) !== null) && TurboModuleRegistry.get("NitroModules") !== null;
}

const sameShape = (shape: readonly number[], expected: readonly number[]) => shape.join() === expected.join();

async function loadModel(): Promise<TowelModel | null> {
  if (!hasNativeModules()) return null;
  const { NitroModules } = await import("react-native-nitro-modules");
  if (!NitroModules.hasHybridObject("TfliteModule") || !NitroModules.hasHybridObject("AssetLoader")) return null;

  // Web の試作と同じファイル（lab/assets.json の台帳のもの）を、アプリに同梱して使う
  const { Asset } = await import("expo-asset");
  const asset = Asset.fromModule(require("../../../public/lab/models/efficientnet_lite0_int8.tflite"));
  // 開発中だけ、開発用のパソコン（Metro）から読む。配布するアプリでは、外から読むことになったら使わない
  if (!__DEV__ && /^https?:/i.test(asset.uri)) return null;
  // Android の配布用のアプリでは、同梱したファイルを URL として直接は読めないため、キャッシュに写したものを渡す
  await asset.downloadAsync();
  if (!asset.localUri) return null;

  const { loadTensorflowModel } = await import("react-native-fast-tflite");
  const model = await loadTensorflowModel({ url: asset.localUri }, []);
  const [input] = model.inputs;
  const [output] = model.outputs;
  if (
    input?.dataType !== "uint8" ||
    !sameShape(input.shape, [1, MODEL_INPUT_SIZE, MODEL_INPUT_SIZE, 3]) ||
    output?.dataType !== "uint8"
  ) {
    model.dispose();
    return null;
  }
  return {
    async run(pixels) {
      const [scores] = await model.run([pixels.buffer]);
      if (!scores) throw new Error("判定の出力がありません");
      // 出力の領域は部品が使い回すため、写しを返す
      return new Uint8Array(scores).slice();
    },
    dispose: () => model.dispose(),
  };
}

async function askCamera(): Promise<boolean> {
  const { requestCameraPermissionsAsync } = await import("expo-image-picker");
  return (await requestCameraPermissionsAsync()).granted;
}

async function capture(): Promise<CapturedPhoto | null> {
  const { launchCameraAsync, CameraType } = await import("expo-image-picker");
  const result = await launchCameraAsync({
    mediaTypes: ["images"],
    cameraType: CameraType.back,
    allowsEditing: false,
    base64: false,
    exif: false,
    quality: 1,
  });
  return result.canceled ? null : (result.assets[0] ?? null);
}

/** 長い辺を MAX_SIDE 以下に縮め、画素に直す（縮小は端末の機能、JPEG の読み取りは jpeg-js） */
async function readPixels(photo: CapturedPhoto) {
  const { ImageManipulator, SaveFormat } = await import("expo-image-manipulator");
  const context = ImageManipulator.manipulate(photo.uri, { maxWidth: DECODE_MAX_SIDE, maxHeight: DECODE_MAX_SIDE });
  let bytes: Uint8Array;
  try {
    if (Math.max(photo.width, photo.height) > MAX_SIDE) {
      context.resize(photo.width >= photo.height ? { width: MAX_SIDE } : { height: MAX_SIDE });
    }
    const image = await context.renderAsync();
    try {
      const small = await image.saveAsync({ format: SaveFormat.JPEG, compress: 1, base64: false });
      const { File } = await import("expo-file-system");
      bytes = await new File(small.uri).bytes();
    } finally {
      image.release();
    }
  } finally {
    context.release();
  }
  // JPEG の読み取りは画面の処理と同じ場所で動く。「確かめています」の表示と、押されたボタンの処理を先に済ませる
  await new Promise((resolve) => setTimeout(resolve, 50));
  const { decode } = await import("jpeg-js");
  return decode(bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 4 });
}

/** 撮影・縮小の一時ファイルを、フォルダごと消す（途中で終わった前回の残りも一緒に消える） */
async function cleanUp(): Promise<void> {
  for (const name of TEMP_DIRECTORIES) {
    try {
      if (requireOptionalNativeModule("FileSystem") === null) return;
      const { Directory, Paths } = await import("expo-file-system");
      const dir = new Directory(Paths.cache, name);
      if (dir.exists) dir.delete();
    } catch {
      // 消せなかったものは、次に入口を開いたときにもう一度消す（中身も場所も記録しない）
    }
  }
}

export const photoDevice: PhotoDevice<CapturedPhoto> = { loadModel, askCamera, capture, readPixels, cleanUp };

/** 撮影中に Android がアプリを終了させていたとき、起動し直した後に受け取れる写真（なければ null） */
export async function takePendingPhoto(): Promise<CapturedPhoto | null> {
  if (Platform.OS !== "android" || !hasNativeModules()) return null;
  try {
    const { getPendingResultAsync } = await import("expo-image-picker");
    const result = await getPendingResultAsync();
    return result && "assets" in result && result.assets ? (result.assets[0] ?? null) : null;
  } catch {
    return null;
  }
}
