// 「タオルを撮る」の入口（任意。Issue #136・D-213-1・D-231-1）。入浴の開始ボタンの下に置く。
//  - 撮らなくても入浴できる。この部品の状態で、開始ボタンを止めない・隠さない
//  - 人物を撮らせない。写真は端末の中だけで確かめ、送らず、残さない。結果を入浴の証明として扱わない（PHOTO-3〜8）
//  - 通らなくても責めない。3 回【仮】で終わりにして、入浴に進んでもらう
//  - 撮影ボーナスのコインは、入浴の完了のときにサーバー側で付く（#284）。ここでは量を持たず、判定結果とモデルの版を onResult で渡すだけにする
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { addAttempt, attemptsLeft, runPhotoCheck, type PhotoJudgement, type PhotoOutcome } from "../shared/photo-check";
import { loadAttempts, saveAttempts } from "./attempts-store";
import { photoDevice, takePendingPhoto, type CapturedPhoto } from "./device";

type Phase = "idle" | "camera" | "judging";

// 画面を切り替えても判定は続くため、部品の外で 1 つに絞る（後の後始末が、前の判定の途中のファイルを消さないように）
let running = false;
// 前回の途中で残った一時ファイルの後始末。終わるのを待ってから次の撮影を始める
let leftovers: Promise<void> = Promise.resolve();

const OUT_OF_ATTEMPTS = "今日はボーナスなしで入ろう。撮らなくても、入浴はいつもどおり記録できます。";

const PASSED = "タオルの写真を確認しました。おふろから出たことを記録すると、撮影ボーナスのコインが付きます。";

function messageFor(outcome: PhotoOutcome, left: number): string | null {
  if (outcome.status === "canceled") return null;
  if (outcome.status === "unavailable") {
    return outcome.reason === "permission"
      ? "カメラを使えませんでした。撮るときは、スマホの設定でカメラを許可してください。撮らなくても入浴できます。"
      : "いまは写真を確かめられませんでした。回数は減っていません。撮らなくても入浴できます。";
  }
  if (outcome.judgement.verdict === "towel") return PASSED;
  return left > 0 ? `タオルとは判断できませんでした。今日はあと ${left} 回撮れます。撮らずに入浴しても大丈夫です。` : OUT_OF_ATTEMPTS;
}

type Props = {
  /** 今日すでに通っている（画面を開き直したとき。もう一度撮らせない） */
  passedBefore: boolean;
  onResult: (judgement: PhotoJudgement) => void | Promise<void>;
};

export function TowelPhotoEntry({ passedBefore, onResult }: Props) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [left, setLeft] = useState<number | null>(null);
  const [passedNow, setPassedNow] = useState(false);
  const passed = passedNow || passedBefore;
  const [message, setMessage] = useState<string | null>(null);
  const mounted = useRef(true);
  const onResultRef = useRef(onResult);
  useEffect(() => {
    onResultRef.current = onResult;
  }, [onResult]);

  const check = useCallback(async (resumed?: CapturedPhoto) => {
    if (running) return;
    running = true;
    const show = (action: () => void) => {
      if (mounted.current) action();
    };
    try {
      show(() => {
        setMessage(null);
        setPhase(resumed ? "judging" : "camera");
      });
      await leftovers;
      let attempts = await loadAttempts();
      if (attemptsLeft(attempts) === 0) {
        if (resumed) await photoDevice.cleanUp();
        show(() => {
          setLeft(0);
          setMessage(OUT_OF_ATTEMPTS);
        });
        return;
      }
      const outcome = await runPhotoCheck(photoDevice, { resumed, onJudging: () => show(() => setPhase("judging")) });
      if (outcome.status === "judged") {
        attempts = addAttempt(attempts);
        await saveAttempts(attempts);
        await onResultRef.current(outcome.judgement);
      }
      const remaining = attemptsLeft(attempts);
      show(() => {
        setLeft(remaining);
        setPassedNow(outcome.status === "judged" && outcome.judgement.verdict === "towel");
        setMessage(messageFor(outcome, remaining));
      });
    } finally {
      running = false;
      show(() => setPhase("idle"));
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    (async () => {
      const attempts = await loadAttempts();
      if (mounted.current) setLeft(attemptsLeft(attempts));
      if (running) return;
      // 撮影中にアプリが終了していたら、その写真を判定する。なければ、前回の途中で残った一時ファイルを消す
      const pending = await takePendingPhoto();
      if (pending) await check(pending);
      else if (!running) leftovers = photoDevice.cleanUp();
    })();
    return () => {
      mounted.current = false;
    };
  }, [check]);

  const busy = phase !== "idle";
  return (
    <View style={styles.box}>
      {!passed && left !== null && left > 0 && (
        <>
          <Pressable
            onPress={() => check()}
            disabled={busy}
            accessibilityRole="button"
            accessibilityState={{ disabled: busy, busy }}
            style={({ pressed }) => [styles.button, (pressed || busy) && styles.dim]}
          >
            <Text style={styles.buttonText}>タオルを撮る（なくても入浴できます）</Text>
          </Pressable>
          <Text style={styles.note}>
            入浴の前にタオルを撮ると、撮影ボーナスのコインが付きます。タオルだけを撮ってください。人や体は写さないでください。写真はこのスマホの中だけで確かめ、外に送らず、確かめた後に消します。
          </Text>
        </>
      )}
      {phase === "judging" && (
        <Text style={styles.message} accessibilityLiveRegion="polite">
          写真を確かめています…（待たずに入浴を始められます）
        </Text>
      )}
      {(message || passed) && (
        <Text style={styles.message} accessibilityLiveRegion="polite">
          {message ?? PASSED}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: 8 },
  button: { borderWidth: 1, borderColor: "#767676", borderRadius: 8, padding: 14, alignItems: "center", minHeight: 48 },
  dim: { opacity: 0.6 },
  buttonText: { color: "#333", fontSize: 16 },
  message: { fontSize: 14, color: "#333" },
  note: { fontSize: 12, color: "#555" },
});
