// 広告動画の BGM・効果音を、外部の音源を使わずにプログラムで合成する（Issue #91・D-027）。
// 自作の合成音なので、利用条件の確認や費用はいらない。同じ引数なら毎回同じ音になる（乱数は固定の種）。
// スマホの通知音に似た音は使わない（本物の通知と取り違えさせないため）。

const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

/**
 * @param {"bright" | "night-to-bright" | "bright-bonus" | "night-to-bright-bonus"} mood BGM の雰囲気（ads.config.mjs の music）。
 *   *-bonus は事前登録特典入りの v2（Issue #150）用。場面の内容に合わせて効果音の位置を変えた（v1 の音は変えていない）
 * @param {number[]} starts 場面の開始時刻（秒。timing.mjs）。場面の数は雰囲気ごとに決まっている（SCENE_COUNT）
 * @param {number} total 全体の長さ（秒）
 * @param {number} sampleRate
 * @returns {{ left: Float32Array, right: Float32Array }} ピークを -3 dBFS にそろえたステレオの波形
 */
export const SCENE_COUNT = { bright: 5, "night-to-bright": 5, "bright-bonus": 6, "night-to-bright-bonus": 5 };

export function synthesizeMusic(mood, starts, total, sampleRate = 48000) {
  if (!(mood in SCENE_COUNT)) throw new Error(`不明な BGM: ${mood}`);
  if (starts.length !== SCENE_COUNT[mood]) throw new Error(`BGM「${mood}」の場面は ${SCENE_COUNT[mood]} つの前提です`);
  const SR = sampleRate;
  const N = Math.round(SR * total);
  const L = new Float32Array(N);
  const R = new Float32Array(N);
  const S = starts;
  const len = (s) => (s + 1 < S.length ? S[s + 1] : total) - S[s];

  let seed = 12345;
  const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

  function add(start, dur, fn, amp = 1, pan = 0) {
    const s0 = Math.max(0, Math.round(start * SR));
    const s1 = Math.min(N, Math.round((start + dur) * SR));
    const gl = amp * Math.cos(((pan + 1) * Math.PI) / 4);
    const gr = amp * Math.sin(((pan + 1) * Math.PI) / 4);
    for (let i = s0; i < s1; i++) {
      const v = fn((i - s0) / SR, dur);
      L[i] += v * gl;
      R[i] += v * gr;
    }
  }
  // オルゴール風の音（倍音つき・減衰）
  function bell(start, midi, amp = 0.25, decay = 0.7, pan = 0) {
    const f = hz(midi);
    add(
      start,
      decay * 4,
      (t) =>
        Math.min(1, t / 0.004) *
        Math.exp(-t / decay) *
        (Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(2 * Math.PI * 2 * f * t) * Math.exp(-t / (decay * 0.4)) + 0.08 * Math.sin(2 * Math.PI * 3.01 * f * t)),
      amp,
      pan,
    );
  }
  // やわらかい持続音
  function pad(start, dur, midis, amp = 0.035) {
    for (const [k, m] of midis.entries()) {
      for (const det of [-0.12, 0.12]) {
        const f = hz(m + det);
        add(
          start,
          dur,
          (t, d) => Math.min(1, t / 0.35) * Math.min(1, (d - t) / 0.35) * (Math.sin(2 * Math.PI * f * t) + 0.15 * Math.sin(2 * Math.PI * 2 * f * t)),
          amp,
          (k % 2 ? 0.3 : -0.3) * Math.sign(det),
        );
      }
    }
  }
  // やわらかい低音
  function bass(start, dur, midi, amp = 0.12) {
    const f = hz(midi);
    add(start, dur, (t, d) => Math.min(1, t / 0.02) * Math.exp(-t / 0.9) * Math.min(1, (d - t) / 0.05) * Math.sin(2 * Math.PI * f * t), amp);
  }
  // コインの音（2 音の高い音）
  function coin(start, amp = 0.22) {
    const sq = (f, t) => Math.sin(2 * Math.PI * f * t) + Math.sin(2 * Math.PI * 3 * f * t) / 3 + Math.sin(2 * Math.PI * 5 * f * t) / 5;
    add(start, 0.07, (t) => sq(hz(83), t) * 0.8, amp, 0.15);
    add(start + 0.07, 0.4, (t) => Math.exp(-t / 0.12) * sq(hz(88), t), amp, 0.15);
  }
  // ガチャのハンドルを回す音と、出てくる音
  function gacha(start, amp = 0.18) {
    for (let k = 0; k < 7; k++) add(start + k * 0.055, 0.03, (t) => Math.exp(-t / 0.008) * (rand() * 2 - 1), amp * 0.9, -0.2);
    add(start + 0.4, 0.35, (t) => Math.sin(2 * Math.PI * (400 + 1400 * (t / 0.35) ** 1.5) * t) * Math.min(1, t / 0.02) * (1 - t / 0.35), amp * 0.6);
    bell(start + 0.75, 84, amp * 1.3, 0.35);
    bell(start + 0.75, 91, amp * 0.8, 0.35);
  }
  // キラキラ
  function sparkle(start, amp = 0.12) {
    const pent = [96, 98, 100, 103, 105, 108];
    for (let k = 0; k < 6; k++) bell(start + k * 0.06, pent[Math.floor(rand() * pent.length)], amp, 0.25, rand() * 1.4 - 0.7);
  }
  // 上がっていく音（場面が明るくなる）
  function rise(start, amp = 0.15) {
    [72, 76, 79, 84].forEach((m, k) => bell(start + k * 0.09, m, amp, 0.5, -0.3 + k * 0.2));
  }
  // 締めの音
  function jingle(start, amp = 0.2) {
    [72, 76, 79].forEach((m, k) => bell(start + k * 0.12, m, amp, 0.6));
    [84, 88, 91].forEach((m) => bell(start + 0.42, m, amp * 0.7, 1.2));
    bass(start + 0.42, 1.6, 48, 0.15);
  }
  // 伴奏（1 場面 1 和音・オルゴールの分散和音）
  function accompany(chords, from, to) {
    for (let s = from; s < to; s++) {
      const c = chords[s];
      pad(S[s], len(s) + 0.3, c.pad);
      bass(S[s], len(s), c.bass);
      const step = len(s) / 8;
      for (let k = 0; k < 8; k++) bell(S[s] + k * step, c.arp[k % c.arp.length], 0.1, 0.5, k % 2 ? 0.35 : -0.35);
    }
  }

  if (mood === "bright") {
    // 最初から明るい（C → Am → F → G → C）
    accompany(
      [
        { pad: [60, 64, 67], bass: 48, arp: [72, 76, 79, 76] },
        { pad: [57, 60, 64], bass: 45, arp: [69, 72, 76, 72] },
        { pad: [53, 57, 60], bass: 41, arp: [69, 72, 77, 72] },
        { pad: [55, 59, 62], bass: 43, arp: [71, 74, 79, 74] },
      ],
      0,
      4,
    );
    pad(S[4], total - S[4], [60, 64, 67]);
    coin(1.55);
    coin(1.95);
    gacha(S[1] + 0.25);
    sparkle(S[2] + 0.35);
    bell(S[3] + 0.4, 88, 0.12, 0.8);
    jingle(S[4] + 0.2);
  } else if (mood === "night-to-bright") {
    // 夜の場面は静かに始まり、3 場面目から明るくなる（Am → F → C → G → C）
    pad(0, S[2] + 0.3, [57, 60, 64], 0.03);
    bell(0.3, 76, 0.07, 1.2);
    bell(1.2, 72, 0.06, 1.2);
    pad(S[1], len(1) + 0.3, [53, 57, 60, 64], 0.03);
    bell(S[1] + 0.3, 81, 0.06, 1.5);
    bass(0, len(0), 45, 0.08);
    bass(S[1], len(1), 41, 0.08);
    accompany(
      [null, null, { pad: [60, 64, 67], bass: 48, arp: [72, 76, 79, 84] }, { pad: [55, 59, 62], bass: 43, arp: [71, 74, 79, 74] }],
      2,
      4,
    );
    rise(S[2] + 0.05);
    coin(S[3] + 0.5);
    pad(S[4], total - S[4], [60, 64, 67]);
    jingle(S[4] + 0.2);
  } else if (mood === "bright-bonus") {
    // 特典入りの広告 A: 最初から明るい（ペット・成長・コイン・お部屋は v1 と同じ流れ）。特典は最後の手前の 1 場面（4）で、キラキラとガチャの音（C → Am → F → G → C → C）
    accompany(
      [
        { pad: [60, 64, 67], bass: 48, arp: [72, 76, 79, 76] },
        { pad: [57, 60, 64], bass: 45, arp: [69, 72, 76, 72] },
        { pad: [53, 57, 60], bass: 41, arp: [69, 72, 77, 72] },
        { pad: [55, 59, 62], bass: 43, arp: [71, 74, 79, 74] },
        { pad: [60, 64, 67], bass: 48, arp: [72, 76, 79, 84] },
      ],
      0,
      5,
    );
    pad(S[5], total - S[5], [60, 64, 67]);
    coin(S[2] + 0.4);
    coin(S[2] + 0.8);
    bell(S[0] + 0.4, 84, 0.12, 0.8);
    bell(S[1] + 0.4, 88, 0.12, 0.8);
    bell(S[3] + 0.4, 88, 0.12, 0.8);
    sparkle(S[4] + 0.35);
    gacha(S[4] + 1.6);
    jingle(S[5] + 0.2);
  } else if (mood === "night-to-bright-bonus") {
    // 特典入りの広告 B: 夜の場面（0・1）は静かに始まり、3 場面目から明るい。特典の場面（3）でキラキラとガチャの音
    pad(0, S[2] + 0.3, [57, 60, 64], 0.03);
    bell(0.3, 76, 0.07, 1.2);
    bell(1.2, 72, 0.06, 1.2);
    pad(S[1], len(1) + 0.3, [53, 57, 60, 64], 0.03);
    bell(S[1] + 0.3, 81, 0.06, 1.5);
    bass(0, len(0), 45, 0.08);
    bass(S[1], len(1), 41, 0.08);
    accompany(
      [
        null,
        null,
        { pad: [60, 64, 67], bass: 48, arp: [72, 76, 79, 84] },
        { pad: [53, 57, 60], bass: 41, arp: [69, 72, 77, 72] },
      ],
      2,
      4,
    );
    rise(S[2] + 0.05);
    sparkle(S[3] + 0.35);
    gacha(S[3] + 1.6);
    pad(S[4], total - S[4], [60, 64, 67]);
    jingle(S[4] + 0.2);
  }

  // 最後 0.5 秒をフェードアウトし、ピークを -3 dBFS にそろえる
  const fadeN = Math.min(N, Math.round(0.5 * SR));
  for (let i = N - fadeN; i < N; i++) {
    const g = (N - i) / fadeN;
    L[i] *= g;
    R[i] *= g;
  }
  let peak = 0;
  for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  const gain = peak > 0 ? 0.708 / peak : 1;
  for (let i = 0; i < N; i++) {
    L[i] *= gain;
    R[i] *= gain;
  }
  return { left: L, right: R };
}

/** 16bit ステレオの WAV にする */
export function toWav({ left, right }, sampleRate = 48000) {
  const N = left.length;
  const buf = Buffer.alloc(44 + N * 4);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + N * 4, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(N * 4, 40);
  const clip = (x) => Math.round(Math.max(-1, Math.min(1, x)) * 32767);
  for (let i = 0; i < N; i++) {
    buf.writeInt16LE(clip(left[i]), 44 + i * 4);
    buf.writeInt16LE(clip(right[i]), 46 + i * 4);
  }
  return buf;
}
