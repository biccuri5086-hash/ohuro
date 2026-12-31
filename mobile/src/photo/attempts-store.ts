// タオルの写真の判定の回数を、この端末にだけ残す（Issue #136）。残すのは「日付:回数」だけ（写真・判定の点数は残さない）。
// 【仮】回数を端末とサーバーのどちらで数えるかは未決定（D-263-3 の保留）。端末の中の 1 つの値で、アカウントごとには分けていない。
import * as SecureStore from "expo-secure-store";
import { parseAttempts, photoDay, serializeAttempts, type PhotoAttempts } from "../shared/photo-check";

const KEY = "ohuro_photo_attempts";
const OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export async function loadAttempts(): Promise<PhotoAttempts> {
  const day = photoDay(Date.now());
  try {
    return parseAttempts(await SecureStore.getItemAsync(KEY, OPTIONS), day);
  } catch {
    return parseAttempts(null, day);
  }
}

export async function saveAttempts(attempts: PhotoAttempts): Promise<void> {
  try {
    await SecureStore.setItemAsync(KEY, serializeAttempts(attempts), OPTIONS);
  } catch {
    // 残せなくても入浴は止めない（回数は仮の決まりで、数え直しになるだけ）
  }
}
