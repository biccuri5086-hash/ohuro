// 新LP（/yado）で使う、所有者が ChatGPT で生成した背景・小物（台帳: art/lp2.json）。
// すべて開発中のコンセプトイメージ。Gate 0 の LP・広告のコンセプト画像に限って使う（DECISIONS.md D-015・D-018 と同じ扱い）。
import bgDressing from "@/assets/lp2/bg-dressing.webp";
import battleKey from "@/assets/lp2/battle-key.webp";
import storyTown from "@/assets/lp2/story-town.webp";
import bgDressingArt from "@/assets/lp2/bg-dressing-art.webp";
import bgDungeonA from "@/assets/lp2/bg-dungeon-door-a.webp";
import bgDungeonB from "@/assets/lp2/bg-dungeon-door-b.webp";
import bgGateNight from "@/assets/lp2/bg-gate-night.webp";
import bgHeroKey from "@/assets/lp2/bg-hero-key.webp";
import bgNightSky from "@/assets/lp2/bg-night-sky.webp";
import bgYadoRoom from "@/assets/lp2/bg-yado-room.webp";
import charAwamoko from "@/assets/lp2/char-awamoko.webp";
import charYuno from "@/assets/lp2/char-yuno.webp";
import charYunoCape from "@/assets/lp2/char-yuno-cape.webp";
import dividerMist from "@/assets/lp2/divider-mist.webp";
import dividerRoofSteam from "@/assets/lp2/divider-roof-steam.webp";
import flowPlatform from "@/assets/lp2/flow-platform.webp";
import towelArt from "@/assets/lp2/towel-art.webp";
import flowAdventure from "@/assets/lp2/flow-2-adventure.webp";
import flowBath from "@/assets/lp2/flow-1-bath.webp";
import flowCoin from "@/assets/lp2/flow-3-coin.webp";
import flowUse from "@/assets/lp2/flow-4-use.webp";
import enemyA from "@/assets/lp2/enemy-kage-a.webp";
import enemyB from "@/assets/lp2/enemy-kage-b.webp";
import enemyBoss from "@/assets/lp2/enemy-boss.webp";
import fxHit from "@/assets/lp2/fx-hit.webp";
import logoBath from "@/assets/lp2/logo-yugekitsune-bath.webp";
import logoWordmark from "@/assets/lp2/logo-wordmark.webp";
import type { StaticImageData } from "next/image";
import propGate from "@/assets/lp2/prop-gate.webp";
import propKey from "@/assets/lp2/prop-key.webp";
import propPhone from "@/assets/lp2/prop-phone.webp";
import propTowel from "@/assets/lp2/prop-towel.webp";

export const BG = {
  nightSky: bgNightSky,
  gateNight: bgGateNight,
  heroKey: bgHeroKey,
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

/** 「ゲームの流れ」の4つの絵（①おふろ ②冒険 ③コイン ④つかう。2026-12-24 受領） */
export const FLOW = { bath: flowBath, adventure: flowAdventure, coin: flowCoin, use: flowUse } as const;

/** 節の境目の絵。roofSteam：紺→クリーム（瓦屋根と湯けむり）、mist：クリーム→紺（湯けむりの帯） */
export const DIVIDER = { roofSteam: dividerRoofSteam, mist: dividerMist } as const;

/** 水彩調のタオル（2026-12-24 受領）。写真風の PROP.towel の代わりに、/yado2 で使う */
export const TOWEL_ART: StaticImageData = towelArt;

/** 流れの4つの絵の足元に敷く、木の台座（2026-12-24 受領） */
export const FLOW_PLATFORM: StaticImageData = flowPlatform;

/** パシャリボーナスの脱衣所（濃い陰影のイラスト。2026-12-24 受領）。写真風の BG.dressing の代わりに、/yado2 で使う */
export const DRESSING_ART: StaticImageData = bgDressingArt;

/** おためしバトルの入口の絵（イメージ。2026-12-24 受領） */
export const BATTLE_KEY: StaticImageData = battleKey;

/** 物語の1枚絵（2026-12-24 受領） */
export const STORY_TOWN: StaticImageData = storyTown;
