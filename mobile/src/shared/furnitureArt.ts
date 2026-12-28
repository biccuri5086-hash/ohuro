import type { ImageSourcePropType } from "react-native";

// 家具の絵（public.items の id ごと）。用意できた品だけを入れる。元の絵との対応は assets/furniture/manifest.json。
// のれんは、棒・左の布・右の布の 3 枚を Web と同じ位置で 1 枚に重ねてある
export const furnitureArt: Readonly<Record<string, ImageSourcePropType>> = {
  furniture_rotenburo_ume: require("../../assets/furniture/rotenburo.png"),
  furniture_senmendai_ume: require("../../assets/furniture/senmendai.png"),
  furniture_rattan_chair_ume: require("../../assets/furniture/rattan-chair.png"),
  furniture_tansu_ume: require("../../assets/furniture/tansu.png"),
  furniture_bookshelf_ume: require("../../assets/furniture/bookshelf.png"),
  furniture_chabudai_ume: require("../../assets/furniture/chabudai.png"),
  furniture_furoisu_ume: require("../../assets/furniture/furoisu.png"),
  furniture_kago_ume: require("../../assets/furniture/kago.png"),
  furniture_andon_ume: require("../../assets/furniture/andon.png"),
  furniture_hanakazari_ume: require("../../assets/furniture/hanakazari.png"),
  furniture_noren_ume: require("../../assets/furniture/noren.png"),
  furniture_marumado_ume: require("../../assets/furniture/marumado.png"),
};
