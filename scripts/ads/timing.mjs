// 広告動画の場面の長さを、声の長さに合わせて決める（Issue #91）。
// 場面は前の場面とクロスフェード（fadeSeconds）で重なる。starts[i] は場面 i のクロスフェードが始まる時刻（秒）。
import { AUDIO, VIDEO } from "./ads.config.mjs";

const round = (x) => Math.round(x * 1000) / 1000;

/**
 * @param {number[]} voiceSeconds 各場面の声の長さ（前後の無音を削った長さ）
 * @returns {{ starts: number[], frameSeconds: number[], voiceStarts: number[], total: number }}
 *   frameSeconds は各場面の静止画を表示する長さ（次の場面と重なる分を含む）
 */
export function sceneTiming(voiceSeconds, video = VIDEO, audio = AUDIO) {
  if (voiceSeconds.length === 0) throw new Error("場面がありません");
  for (const v of voiceSeconds) {
    if (!(Number.isFinite(v) && v > 0)) throw new Error(`声の長さが不正です: ${v}`);
  }
  const minStep = video.sceneSeconds - video.fadeSeconds; // 元の動画（無音）の場面の間隔
  const starts = [0];
  for (let i = 0; i < voiceSeconds.length - 1; i++) {
    starts.push(round(starts[i] + Math.max(minStep, audio.leadSeconds + voiceSeconds[i] + audio.gapSeconds)));
  }
  const last = voiceSeconds.length - 1;
  const total = round(starts[last] + Math.max(video.sceneSeconds, audio.leadSeconds + voiceSeconds[last] + audio.tailSeconds));
  const frameSeconds = starts.map((s, i) => round(i < last ? starts[i + 1] - s + video.fadeSeconds : total - s));
  const voiceStarts = starts.map((s) => round(s + audio.leadSeconds));
  return { starts, frameSeconds, voiceStarts, total };
}
