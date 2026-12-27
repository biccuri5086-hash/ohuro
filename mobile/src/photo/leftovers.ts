// 前回の途中で残った、撮影・縮小の一時ファイルの後始末（Issue #136・PHOTO-7）。
// 撮影の入口（TowelPhotoEntry）が出ない画面でも動くよう、入口とは分けて持つ（判定の途中で入浴を始めてアプリが終了した場合など）
import { photoDevice } from "./device";

let checking = false;
// 終わるのを待ってから次の撮影を始める（新しい写真を消さないように）
let cleaning: Promise<void> = Promise.resolve();

/** 撮影・判定を始める。別の判定が動いているときは false */
export function beginPhotoCheck(): boolean {
  if (checking) return false;
  checking = true;
  return true;
}

export function endPhotoCheck(): void {
  checking = false;
}

export const isPhotoChecking = () => checking;

/** 残った一時ファイルを消す。判定の途中なら何もしない（判定の最後に必ず消すため） */
export function cleanUpLeftovers(): Promise<void> {
  if (!checking) cleaning = cleaning.then(() => photoDevice.cleanUp());
  return cleaning;
}

/** 動いている後始末が終わるのを待つ */
export const leftoversCleaned = () => cleaning;
