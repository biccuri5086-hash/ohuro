import Image from "next/image";
import asahigitsune from "@/assets/characters/asahigitsune.webp";
import hinomaru from "@/assets/characters/hinomaru.webp";
import furopen from "@/assets/characters/furopen.webp";
import hotarubi from "@/assets/characters/hotarubi.webp";
import ishikorori from "@/assets/characters/ishikorori.webp";
import kuragera from "@/assets/characters/kuragera.webp";
import mizuhane from "@/assets/characters/mizuhane.webp";
import rakkoru from "@/assets/characters/rakkoru.webp";
import ryuusei from "@/assets/characters/ryuusei.webp";
import yugekitsune from "@/assets/characters/yugekitsune.webp";
import yuzukapi from "@/assets/characters/yuzukapi.webp";
import yuzunyan from "@/assets/characters/yuzunyan.webp";

// 画像生成 AI で作ったコンセプト画像（台帳: art/characters.json、DECISIONS.md D-015）。
// 開発中のコンセプトイメージとして表示する。
export const CHARACTERS = {
  asahigitsune: { src: asahigitsune, name: "あさひぎつね" },
  furopen: { src: furopen, name: "ふろペン" },
  kuragera: { src: kuragera, name: "くらげら" },
  mizuhane: { src: mizuhane, name: "みずはね" },
  rakkoru: { src: rakkoru, name: "らっこる" },
  ryuusei: { src: ryuusei, name: "りゅうせい" },
  yugekitsune: { src: yugekitsune, name: "ゆげきつね" },
  yuzukapi: { src: yuzukapi, name: "ゆずかぴ" },
  yuzunyan: { src: yuzunyan, name: "ゆずにゃん" },
  ishikorori: { src: ishikorori, name: "いしころり" },
  hinomaru: { src: hinomaru, name: "ひのまる" },
  hotarubi: { src: hotarubi, name: "ほたるび" },
} as const;

export type CharacterId = keyof typeof CHARACTERS;

export function CharacterImage({
  id,
  className,
  priority = false,
  sizes = "160px",
}: {
  id: CharacterId;
  className?: string;
  priority?: boolean;
  sizes?: string;
}) {
  const c = CHARACTERS[id];
  return (
    <Image
      src={c.src}
      alt={`${c.name}（お湯わらしのイメージ・開発中のコンセプト）`}
      className={className}
      priority={priority}
      sizes={sizes}
    />
  );
}
