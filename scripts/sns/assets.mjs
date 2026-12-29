// SNS 投稿の画像・動画で使う素材と、選べる背景・キャラ・動きの一覧。ideas-*.json の値はここにあるものだけ使える。
const lp2 = "src/assets/lp2";
const ch = "src/assets/characters";

export const BACKGROUNDS = {
  "night-sky": { file: `${lp2}/bg-night-sky.webp`, pos: "50% 100%" },
  "gate-night": { file: `${lp2}/bg-gate-night.webp`, pos: "50% 80%" },
  dressing: { file: `${lp2}/bg-dressing.webp`, pos: "50% 100%" },
  "dressing-night": { file: `${lp2}/bg-dressing-art.webp`, pos: "50% 100%" },
  "yado-room": { file: `${lp2}/bg-yado-room.webp`, pos: "50% 100%" },
  dungeon: { file: `${lp2}/bg-dungeon-door-a.webp`, pos: "50% 100%" },
  town: { file: `${lp2}/story-town.webp`, pos: "38% 100%" },
};

// h: 縦の大きさ（1 = 標準）。絵の透明な余白は描画時に切り取る。steam: 湯気を足す
export const CHARACTERS = {
  yuno: { file: `${lp2}/char-yuno.webp`, h: 1 },
  "yuno-bath": { file: `${lp2}/flow-1-bath.webp`, h: 1.05, steam: true },
  "yuno-cape": { file: `${lp2}/char-yuno-cape.webp`, h: 1 },
  awamoko: { file: `${lp2}/char-awamoko.webp`, h: 0.95 },
  asahigitsune: { file: `${ch}/asahigitsune.webp`, h: 0.95 },
  furopen: { file: `${ch}/furopen.webp`, h: 0.95 },
  hinomaru: { file: `${ch}/hinomaru.webp`, h: 0.95 },
  hotarubi: { file: `${ch}/hotarubi.webp`, h: 0.95 },
  ishikorori: { file: `${ch}/ishikorori.webp`, h: 0.95 },
  kuragera: { file: `${ch}/kuragera.webp`, h: 0.95 },
  mizuhane: { file: `${ch}/mizuhane.webp`, h: 0.95 },
  rakkoru: { file: `${ch}/rakkoru.webp`, h: 0.95 },
  ryuusei: { file: `${ch}/ryuusei.webp`, h: 0.95 },
  yugekitsune: { file: `${ch}/yugekitsune.webp`, h: 0.95 },
  yuzukapi: { file: `${ch}/yuzukapi.webp`, h: 0.95, steam: true },
  yuzunyan: { file: `${ch}/yuzunyan.webp`, h: 0.95 },
  kage: { file: `${lp2}/enemy-kage-b.webp`, h: 0.95 },
  "kage-big": { file: `${lp2}/enemy-kage-a.webp`, h: 0.85 },
  phone: { file: `${lp2}/prop-phone.webp`, h: 0.8 },
  towel: { file: `${lp2}/prop-towel.webp`, h: 0.7 },
  key: { file: `${lp2}/prop-key.webp`, h: 0.8 },
  gacha: { file: "src/assets/props/gacha.webp", h: 0.95 },
  coin: { file: `${lp2}/flow-3-coin.webp`, h: 0.85 },
};

export const MOTIONS = ["breathe", "hop", "sway", "sink", "pop", "shake", "float"];
export const LOGO = `${lp2}/logo-wordmark.webp`;
export const CONCEPT_NOTE = "開発中のアプリ・コンセプトイメージ";
