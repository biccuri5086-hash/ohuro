// ログイン状態（Supabase のセッション）を、端末の安全な保存場所（iPhone の Keychain・Android の Keystore）に置く（Issue #137）。
// 1 つの値に入る大きさに上限があるため、分けて保存する（分け方は src/lib/app/auth.ts。ルートのテストで検証）。
// 端末の外には出さない。ログアウトで消す。
import * as SecureStore from "expo-secure-store";
import { secureStoreKey, splitForSecureStore } from "../shared/app";

const OPTIONS: SecureStore.SecureStoreOptions = {
  // 端末のロックを解除している間だけ読める。バックアップで別の端末に移らない
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

async function readCount(key: string): Promise<number> {
  const raw = await SecureStore.getItemAsync(secureStoreKey(key, "count"), OPTIONS);
  const n = raw === null ? 0 : Number(raw);
  return Number.isInteger(n) && n > 0 && n < 100 ? n : 0;
}

export const secureSessionStorage = {
  async getItem(key: string): Promise<string | null> {
    const count = await readCount(key);
    if (count === 0) return null;
    const parts: string[] = [];
    for (let i = 0; i < count; i++) {
      const part = await SecureStore.getItemAsync(secureStoreKey(key, i), OPTIONS);
      if (part === null) return null;
      parts.push(part);
    }
    return parts.join("");
  },

  async setItem(key: string, value: string): Promise<void> {
    await this.removeItem(key);
    const chunks = splitForSecureStore(value);
    for (const [i, chunk] of chunks.entries()) {
      await SecureStore.setItemAsync(secureStoreKey(key, i), chunk, OPTIONS);
    }
    await SecureStore.setItemAsync(secureStoreKey(key, "count"), String(chunks.length), OPTIONS);
  },

  async removeItem(key: string): Promise<void> {
    const count = await readCount(key);
    for (let i = 0; i < count; i++) await SecureStore.deleteItemAsync(secureStoreKey(key, i), OPTIONS);
    await SecureStore.deleteItemAsync(secureStoreKey(key, "count"), OPTIONS);
  },
};
