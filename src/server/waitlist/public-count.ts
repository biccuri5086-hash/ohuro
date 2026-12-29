import "server-only";
import { getWaitlist } from "./index";

/** この人数に届くまで、LP に登録者数を出さない（D-233-1。相談役の指示「30人以上になってから」） */
export const PUBLIC_COUNT_MIN = 30;
/** 数えるのに時間がかかるときは、数字を出さずにページを表示する */
const TIMEOUT_MS = 3000;

/**
 * LP に出す登録者数。合計の数字だけを返す（メールアドレスなどは返さない）。
 * 30人未満・取得の失敗・時間切れのときは null（＝表示しない）。推測の数字や固定の数字で補わない。
 */
export async function getPublicSignupCount(
  count: () => Promise<number> = () => getWaitlist().service.countConfirmedActive(),
  timeoutMs = TIMEOUT_MS,
): Promise<number | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const n = await Promise.race([
      Promise.resolve().then(count),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
      }),
    ]);
    return Number.isSafeInteger(n) && n >= PUBLIC_COUNT_MIN ? n : null;
  } catch (e) {
    // 接続先などを出さないよう、種類だけを記録する
    console.warn("[waitlist] 登録者数を取得できませんでした:", e instanceof Error ? e.name : "unknown");
    return null;
  } finally {
    clearTimeout(timer);
  }
}
