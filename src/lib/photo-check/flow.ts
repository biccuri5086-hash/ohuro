// タオルの写真を撮って判定する流れ（Issue #136）。端末の部品（カメラ・ファイル・モデル）は PhotoDevice として受け取り、ここでは持たない。
//  - 写真・画素・URI を戻り値やログに残さない。返すのは判定結果とモデルの版だけ
//  - 成功・失敗・途中の例外のどれでも、最後に必ず一時ファイルを消す（PHOTO-7）
//  - 判定できなかったとき（部品がない・カメラの許可がない・途中の失敗）は「通らなかった」と区別し、回数を減らさない
import type { Rgba } from "./compare";
import { judgeModelOutput, type PhotoJudgement } from "./postprocess";
import { toModelInput } from "./preprocess";

export type TowelModel = {
  /** 224×224 の RGB（uint8）を渡し、1000 種類の出力（uint8）を受け取る */
  run(input: Uint8Array<ArrayBuffer>): Promise<Uint8Array>;
  dispose(): void;
};

export type PhotoDevice<Photo> = {
  /** モデルを読む。この端末・このアプリで使えないときは null */
  loadModel(): Promise<TowelModel | null>;
  /** カメラの許可を求める */
  askCamera(): Promise<boolean>;
  /** 1 枚撮る。やめたときは null */
  capture(): Promise<Photo | null>;
  readPixels(photo: Photo): Promise<{ data: Rgba; width: number; height: number }>;
  /** 撮影・縮小で作られた一時ファイルをすべて消す */
  cleanUp(): Promise<void>;
};

export type PhotoOutcome =
  | { status: "judged"; judgement: PhotoJudgement }
  | { status: "canceled" }
  | { status: "unavailable"; reason: "unsupported" | "permission" | "failed" };

/**
 * 撮影して判定する。resumed を渡したときは撮影せず、その写真を判定する
 * （撮影中に Android がアプリを終了させ、起動し直したときに受け取った写真）
 */
export async function runPhotoCheck<Photo>(
  device: PhotoDevice<Photo>,
  options: { onJudging?: () => void; resumed?: Photo } = {},
): Promise<PhotoOutcome> {
  let model: TowelModel | null = null;
  try {
    // 撮ってから「使えない」と分かることがないよう、モデルを先に読む
    model = await device.loadModel();
    if (!model) return { status: "unavailable", reason: "unsupported" };
    if (options.resumed === undefined && !(await device.askCamera())) return { status: "unavailable", reason: "permission" };
    const photo = options.resumed ?? (await device.capture());
    if (photo === null) return { status: "canceled" };
    options.onJudging?.();
    const { data, width, height } = await device.readPixels(photo);
    const input = toModelInput(data, width, height);
    return { status: "judged", judgement: judgeModelOutput(await model.run(input)) };
  } catch {
    // エラーの中身には一時ファイルの場所が入ることがあるため、記録も表示もしない
    return { status: "unavailable", reason: "failed" };
  } finally {
    try {
      // モデルの入力の領域には縮小した画素が残るため、判定ごとに解放する
      model?.dispose();
    } catch {
      // 解放に失敗しても、判定の結果と一時ファイルの後始末は続ける
    }
    await device.cleanUp();
  }
}
