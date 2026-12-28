// リール用の短い BGM（オルゴール風）。自作の合成音なので、外部の音源・費用は使わない。
import { toWav } from "../ads/synth-audio.mjs";
const CHORDS = [[60, 64, 67, 72], [57, 60, 64, 69], [53, 57, 60, 65], [55, 59, 62, 67]];
const MELODY = [2, 0, 3, 2, 1, 2, 3, 1];

export function bgm(total, sampleRate = 48000) {
  const n = Math.round(total * sampleRate), out = new Float32Array(n), beat = 0.36;
  const note = (start, midi, amp, decay) => {
    const f = 440 * 2 ** ((midi - 69) / 12), s0 = Math.round(start * sampleRate);
    for (let i = s0; i < Math.min(n, s0 + decay * 4 * sampleRate); i++) {
      const t = (i - s0) / sampleRate;
      out[i] += amp * Math.min(1, t / 0.005) * Math.exp(-t / decay) * (Math.sin(2 * Math.PI * f * t) + 0.25 * Math.sin(4 * Math.PI * f * t));
    }
  };
  for (let k = 0; k * beat < total - 0.5; k++) {
    const c = CHORDS[Math.floor(k / 8) % 4];
    note(k * beat, c[MELODY[k % 8]] + 12, 0.16, 0.5);
    if (k % 4 === 0) note(k * beat, c[0] - 12, 0.2, 0.9);
  }
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  for (let i = 0; i < n; i++) out[i] *= (0.5 / (peak || 1)) * Math.min(1, (n - i) / sampleRate / 0.8);
  return toWav({ left: out, right: out }, sampleRate);
}
