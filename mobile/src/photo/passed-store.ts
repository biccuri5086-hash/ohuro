// 写真チェックに通ったことの控えを、この端末にだけ残す（Issue #284）。中身は src/lib/photo-check/passed.ts（写真・点数は残さない）
import * as SecureStore from "expo-secure-store";
import { parsePhotoPass, serializePhotoPass, type PhotoPass } from "../shared/photo-check";

const KEY = "ohuro_photo_pass";
const OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export async function loadPhotoPass(userId: string, day: string): Promise<PhotoPass | null> {
  try {
    return parsePhotoPass(await SecureStore.getItemAsync(KEY, OPTIONS), userId, day);
  } catch {
    return null;
  }
}

export async function savePhotoPass(pass: PhotoPass): Promise<void> {
  try {
    await SecureStore.setItemAsync(KEY, serializePhotoPass(pass), OPTIONS);
  } catch {
    // 残せなくても入浴は止めない（この日の撮影ボーナスだけ付かないことがある）
  }
}

export async function clearPhotoPass(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(KEY, OPTIONS);
  } catch {
    // 消せなくても、日付が変われば使わない
  }
}
