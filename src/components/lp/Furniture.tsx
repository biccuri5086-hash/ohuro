import Image from "next/image";
import type { CSSProperties } from "react";
import andon from "@/assets/furniture/andon.webp";
import bookshelf from "@/assets/furniture/bookshelf.webp";
import chabudai from "@/assets/furniture/chabudai.webp";
import furoisu from "@/assets/furniture/furoisu.webp";
import hanakazari from "@/assets/furniture/hanakazari.webp";
import kago from "@/assets/furniture/kago.webp";
import marumado from "@/assets/furniture/marumado.webp";
import rattanChair from "@/assets/furniture/rattan-chair.webp";
import rotenburo from "@/assets/furniture/rotenburo.webp";
import senmendai from "@/assets/furniture/senmendai.webp";
import tansu from "@/assets/furniture/tansu.webp";

// 画像生成 AI で作った家具のコンセプト画像（台帳: art/furniture.json、DECISIONS.md D-015・D-016）。
// 開発中のコンセプトイメージとして表示する。のれん（開始演出用）は NorenIntro.tsx で読み込む。
export const FURNITURE = {
  andon: { src: andon, name: "行灯" },
  bookshelf: { src: bookshelf, name: "本棚" },
  chabudai: { src: chabudai, name: "ちゃぶ台" },
  furoisu: { src: furoisu, name: "風呂いす" },
  hanakazari: { src: hanakazari, name: "花飾り" },
  kago: { src: kago, name: "脱衣かご" },
  marumado: { src: marumado, name: "丸窓" },
  "rattan-chair": { src: rattanChair, name: "籐の椅子" },
  rotenburo: { src: rotenburo, name: "露天風呂" },
  senmendai: { src: senmendai, name: "洗面台" },
  tansu: { src: tansu, name: "たんす" },
} as const;

export type FurnitureId = keyof typeof FURNITURE;

/**
 * 家具の画像。場面の飾りとして並べるときは decorative で代替テキストを空にする
 * （場面全体の説明は、場面を囲む要素の aria-label か figcaption で伝える）。
 */
export function FurnitureImage({
  id,
  className,
  style,
  sizes = "160px",
  priority = false,
  decorative = false,
}: {
  id: FurnitureId;
  className?: string;
  style?: CSSProperties;
  sizes?: string;
  priority?: boolean;
  decorative?: boolean;
}) {
  const f = FURNITURE[id];
  return (
    <Image
      src={f.src}
      alt={decorative ? "" : `${f.name}（家具のイメージ・開発中のコンセプト）`}
      className={className}
      style={style}
      sizes={sizes}
      priority={priority}
    />
  );
}
