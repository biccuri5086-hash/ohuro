// 写真チェックに通ったことを、入浴の記録に付ける（Issue #284）。
//  - 送るのは入浴の記録の ID と、判定に使ったモデルの版だけ。写真・点数・コインの量は送らない（量と付与は DB が決める）
//  - 撮影は入浴の前なので、通ったことを端末に控えておき、入浴中の記録ができたら送る。届かなければ、画面を開いたときと完了の前にもう一度送る
//  - 送れなくても入浴の開始・完了は止めない（撮影ボーナスだけ付かない。D-231-1）
import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useState } from "react";
import { clearPhotoPass, loadPhotoPass, savePhotoPass } from "../photo/passed-store";
import { photoDay, type PhotoJudgement } from "../shared/photo-check";

/** 完了の前に、送り終わるのを待つ長さの上限（ミリ秒） */
const SEND_WAIT_MS = 5000;

type OpenRecord = { id: number | string; bath_date: string };

export function usePhotoBonus(supabase: SupabaseClient, userId: string, openRecord: OpenRecord | null) {
  const [passedDay, setPassedDay] = useState<string | null>(null);
  const recordId = openRecord ? String(openRecord.id) : null;
  const bathDate = openRecord?.bath_date ?? null;

  useEffect(() => {
    let active = true;
    const day = photoDay(Date.now());
    loadPhotoPass(userId, day).then((pass) => {
      if (active && pass) setPassedDay(day);
    });
    return () => {
      active = false;
    };
  }, [userId]);

  const send = useCallback(async () => {
    if (!recordId || !bathDate) return;
    const pass = await loadPhotoPass(userId, bathDate);
    if (!pass) return;
    try {
      const { error } = await supabase.rpc("record_bath_photo_check", { p_record_id: recordId, p_model_version: pass.model });
      if (!error) await clearPhotoPass();
    } catch {
      // 控えを残しておき、次の機会にもう一度送る
    }
  }, [supabase, userId, recordId, bathDate]);

  // 入浴中の記録ができたとき・入浴中に判定が終わったとき・入浴中の画面を開き直したときに送る
  useEffect(() => {
    void send();
  }, [send, passedDay]);

  const onResult = useCallback(
    async (judgement: PhotoJudgement) => {
      if (judgement.verdict !== "towel") return;
      const day = photoDay(Date.now());
      await savePhotoPass({ userId, day, model: judgement.model });
      setPassedDay(day);
    },
    [userId],
  );

  /** 完了を記録する前に呼ぶ。届いていない結果を送る。長くは待たない */
  const settle = useCallback(async () => {
    await Promise.race([send(), new Promise<void>((resolve) => setTimeout(resolve, SEND_WAIT_MS))]);
  }, [send]);

  return { passedToday: passedDay !== null && passedDay === photoDay(Date.now()), onResult, settle };
}
