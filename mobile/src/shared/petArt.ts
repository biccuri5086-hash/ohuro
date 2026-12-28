import type { ImageSourcePropType } from "react-native";

// お湯わらしの絵（public.items の id ごと）。用意できた子だけを入れる。元の絵との対応は assets/pets/manifest.json
export const petArt: Readonly<Record<string, ImageSourcePropType>> = {
  pet_yunosuke: require("../../assets/pets/yunosuke.png"),
};
