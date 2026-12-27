// いまの「1 日」（日本時間の朝 4 時区切り【仮】）。画面を開いたまま日付が変わっても、新しい日付にする（Issue #136）。
// 写真チェックの回数・通ったかどうかは 1 日ごとなので、前の日の状態を翌日に残さないために使う。
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { photoDay } from "../shared/photo-check";

/** 画面を開いたままのときに、日付を確かめる間隔（ミリ秒） */
const CHECK_INTERVAL_MS = 60_000;

export function usePhotoDay(): string {
  const [day, setDay] = useState(() => photoDay(Date.now()));
  useEffect(() => {
    const update = () => setDay(photoDay(Date.now())); // 同じ日付なら、画面は作り直されない
    // アプリが裏にある間はタイマーが止まることがあるため、戻ったときにも確かめる
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") update();
    });
    const timer = setInterval(update, CHECK_INTERVAL_MS);
    return () => {
      sub.remove();
      clearInterval(timer);
    };
  }, []);
  return day;
}
