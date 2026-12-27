// コインの残高と、入浴の完了でもらったコインの読み取り（Issue #271）。
//  - 付与は DB の関数 record_bath_finish の中で済んでいる。ここでは本人の台帳（RLS）と残高を読むだけで、量を決めない・送らない
//  - 入浴の開始・完了の操作を待たせない: 読み取りは操作と別に行い、失敗しても操作の結果や「再読み込み」の表示に影響させない
import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState } from "react";
import { COIN_REASON_BATH_FINISH, COIN_REASON_PHOTO_BONUS, formatCoinBalance, formatEarnedCoins, parseCoinAmount } from "../shared/app";

export function useCoins(supabase: SupabaseClient, userId: string) {
  const [balanceText, setBalanceText] = useState<string | null>(null);
  const [earnedText, setEarnedText] = useState<string | null>(null);
  // 遅れて届いた古い応答で、新しい表示を上書きしない
  const balanceRequest = useRef(0);
  const earnedRequest = useRef(0);

  const refreshBalance = useCallback(async () => {
    const request = ++balanceRequest.current;
    let balance: number | null = null;
    try {
      const { data, error } = await supabase.rpc("my_coin_balance");
      if (!error) balance = parseCoinAmount(data);
    } catch {
      // 下で「読み込めませんでした」と表示する
    }
    if (request === balanceRequest.current) setBalanceText(formatCoinBalance(balance));
  }, [supabase]);

  useEffect(() => {
    void refreshBalance();
    return () => {
      balanceRequest.current++;
      earnedRequest.current++;
    };
  }, [refreshBalance]);

  /** 完了を記録した入浴について、付いたコインを台帳から読んで表示し、残高を読み直す */
  const showEarned = useCallback(
    async (recordId: number | string) => {
      const request = ++earnedRequest.current;
      void refreshBalance();
      try {
        const { data, error } = await supabase
          .from("coin_ledger")
          .select("reason, amount")
          .eq("user_id", userId)
          .eq("bath_record_id", String(recordId))
          .in("reason", [COIN_REASON_BATH_FINISH, COIN_REASON_PHOTO_BONUS]);
        if (error || request !== earnedRequest.current) return;
        const amountOf = (reason: string) => parseCoinAmount(data.find((row) => row.reason === reason)?.amount);
        setEarnedText(formatEarnedCoins(amountOf(COIN_REASON_BATH_FINISH), amountOf(COIN_REASON_PHOTO_BONUS)));
      } catch {
        // 読めなかったときは何も言わない（付いていないとは限らないため）
      }
    },
    [supabase, userId, refreshBalance],
  );

  /** 次の操作を始めるときに、前の「もらいました」を消す */
  const clearEarned = useCallback(() => {
    earnedRequest.current++;
    setEarnedText(null);
  }, []);

  return { balanceText, earnedText, refreshBalance, showEarned, clearEarned };
}
