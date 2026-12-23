// 新LP（/yado）で使う、所有者が ChatGPT で生成した背景・小物（台帳: art/lp2.json）。
// すべて開発中のコンセプトイメージ。Gate 0 の LP・広告のコンセプト画像に限って使う（DECISIONS.md D-015・D-018 と同じ扱い）。
import bgDressing from "@/assets/lp2/bg-dressing.webp";
import bgDungeonA from "@/assets/lp2/bg-dungeon-door-a.webp";
import bgDungeonB from "@/assets/lp2/bg-dungeon-door-b.webp";
import bgGateNight from "@/assets/lp2/bg-gate-night.webp";
import bgNightSky from "@/assets/lp2/bg-night-sky.webp";
import bgYadoRoom from "@/assets/lp2/bg-yado-room.webp";
import charAwamoko from "@/assets/lp2/char-awamoko.webp";
import charYuno from "@/assets/lp2/char-yuno.webp";
import charYunoCape from "@/assets/lp2/char-yuno-cape.webp";
import enemyA from "@/assets/lp2/enemy-kage-a.webp";
import enemyB from "@/assets/lp2/enemy-kage-b.webp";
import enemyBoss from "@/assets/lp2/enemy-boss.webp";
import fxHit from "@/assets/lp2/fx-hit.webp";
import logoBath from "@/assets/lp2/logo-yugekitsune-bath.webp";
import logoWordmark from "@/assets/lp2/logo-wordmark.webp";
import propGate from "@/assets/lp2/prop-gate.webp";
import propKey from "@/assets/lp2/prop-key.webp";
import propPhone from "@/assets/lp2/prop-phone.webp";
import propTowel from "@/assets/lp2/prop-towel.webp";

export const BG = {
  nightSky: bgNightSky,
  gateNight: bgGateNight,
  dungeonA: bgDungeonA,
  dungeonB: bgDungeonB,
  yadoRoom: bgYadoRoom,
  dressing: bgDressing,
} as const;

export const PROP = {
  gate: propGate,
  key: propKey,
  phone: propPhone,
  towel: propTowel,
  enemyA,
  enemyB,
  fxHit,
} as const;

export const LOGO = logoBath;
export const LOGO_WORDMARK = logoWordmark;

// 所有者の素材。ゆのすけ（旧称ゆげきつね）・あわもこ・洞窟の番人。
export const CHAR = { yuno: charYuno, yunoCape: charYunoCape, awamoko: charAwamoko, boss: enemyBoss } as const;
