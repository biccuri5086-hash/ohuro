import type { ImageSourcePropType } from "react-native";

// 部屋の背景の絵（public.items の id ごと。D-397-1）。元の絵との対応は assets/room/manifest.json
export const roomBackgroundArt: Readonly<Record<string, ImageSourcePropType>> = {
  decor_awashizuku_haikei: require("../../assets/room/awashizuku.jpg"),
  decor_tsukiusagi_haikei: require("../../assets/room/tsukiusagi.jpg"),
  decor_sakura_haikei: require("../../assets/room/sakura.jpg"),
  decor_yukimi_haikei: require("../../assets/room/yukimi.jpg"),
  decor_yuzu_haikei: require("../../assets/room/yuzu.jpg"),
  decor_kingyo_haikei: require("../../assets/room/kingyo.jpg"),
};
