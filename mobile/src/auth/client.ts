// アプリから使う Supabase のクライアント（Issue #137）。
//  - 使うのは公開してよい URL と anon キーだけ（EXPO_PUBLIC_*。アプリに埋め込まれるため秘密の鍵は入れない）
//  - データの読み書きは利用者の JWT で行い、RLS で本人の行だけに絞る
//  - ログイン状態は端末の安全な保存場所に置く（storage.ts）
import "react-native-url-polyfill/auto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { AppState } from "react-native";
import { readAppAuthEnv } from "../shared/app";
import { secureSessionStorage } from "./storage";

// Expo は EXPO_PUBLIC_ で始まる値だけを、書き出しのときにアプリに埋め込む（1 つずつ書く必要がある）
const env = readAppAuthEnv({
  EXPO_PUBLIC_SUPABASE_URL: process.env.EXPO_PUBLIC_SUPABASE_URL,
  EXPO_PUBLIC_SUPABASE_ANON_KEY: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
});

/** 設定がないときは null（ログインを使えない。画面で「準備中」と出す） */
export const supabase: SupabaseClient | null = env
  ? createClient(env.supabaseUrl, env.supabaseAnonKey, {
      auth: {
        storage: secureSessionStorage,
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: false,
      },
    })
  : null;

// アプリが前面にあるときだけ、ログイン状態を自動で更新する
if (supabase) {
  AppState.addEventListener("change", (state) => {
    if (state === "active") supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });
}
