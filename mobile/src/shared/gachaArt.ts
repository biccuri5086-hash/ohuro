import type { ImageSourcePropType } from "react-native";

// ガチャ画面の絵（D-397-1）。元の絵との対応は assets/gacha/manifest.json
export const gachaArt: Readonly<Record<"background" | "machine", ImageSourcePropType>> = {
  background: require("../../assets/gacha/background.png"),
  machine: require("../../assets/gacha/machine.png"),
};

/** 玉の絵（★ごと。金 = ★3、紫 = ★2、水色 = ★1【仮】） */
export const gachaBallArt: Readonly<Record<number, ImageSourcePropType>> = {
  1: require("../../assets/gacha/ball-star1.png"),
  2: require("../../assets/gacha/ball-star2.png"),
  3: require("../../assets/gacha/ball-star3.png"),
};
