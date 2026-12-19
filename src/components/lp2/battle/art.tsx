import Image from "next/image";
import type { StaticImageData } from "next/image";
import { CHARACTERS } from "@/components/lp/Characters";
import type { Element } from "./engine";

// バトルに使う絵。所有者の素材（quest-lp-demo/lp-preview-assets/）のうち、リポジトリに無いものは null のまま。
// 届いたら src/assets/lp2/battle/ に置いて、ここで読み込むだけで差し替わる（null の間は色つきの仮の丸を出す）。
//   yuno    ← fox.webp（仕様書の「ゆげきつね」＝ゆのすけ）
//   awamoko ← awamoko.png
//   boss    ← boss.webp
//   wearing ← wearing.webp（湯上がりケープの着用イメージ）
export const BATTLE_ART: Record<"yuno" | "awamoko" | "mizuhane" | "boss" | "wearing", StaticImageData | null> = {
  yuno: null,
  awamoko: null,
  mizuhane: CHARACTERS.mizuhane.src,
  boss: null,
  wearing: null,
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
