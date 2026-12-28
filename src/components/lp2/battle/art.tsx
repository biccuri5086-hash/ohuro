import Image from "next/image";
import type { StaticImageData } from "next/image";
import { CHARACTERS } from "@/components/lp/Characters";
import { CHAR } from "@/components/lp2/assets";
import type { Element } from "./engine";

// バトルに使う絵。所有者の素材（quest-lp-demo/lp-preview-assets/）のうち、リポジトリに無いものは null のまま。
// 届いたものは src/assets/lp2/ に置き（台帳 art/lp2.json）、assets.ts の CHAR から読み込む。null の間は色つきの仮の丸を出す。
//   wearing ← char-yuno-cape.webp（湯上がりケープの着用イメージ）
export const BATTLE_ART: Record<"yuno" | "awamoko" | "mizuhane" | "boss" | "wearing", StaticImageData | null> = {
  yuno: CHAR.yuno,
  awamoko: CHAR.awamoko,
  mizuhane: CHARACTERS.mizuhane.src,
  boss: CHAR.boss,
  wearing: CHAR.yunoCape,
};

const TONE: Record<Element, string> = { hot: "#f4a73b", foam: "#9fd6ff", water: "#5aa6e8" };

export function Portrait({ id, element, label, className }: { id: keyof typeof BATTLE_ART; element: Element; label: string; className?: string }) {
  const src = BATTLE_ART[id];
  if (src) return <Image src={src} alt="" sizes="96px" className={className} />;
  return (
    <span className={className} style={{ background: TONE[element], display: "grid", placeItems: "center", borderRadius: "50%", fontWeight: 800, color: "#1c2150" }} aria-hidden="true">
      {label.slice(0, 1)}
    </span>
  );
}
