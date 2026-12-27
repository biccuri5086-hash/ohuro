"use client";

import { useState } from "react";
import { CharacterImage, CHARACTERS, type CharacterId } from "@/components/lp/Characters";
import styles from "./characterMotion.module.css";

// キャラクターの動きの試作（開発用）。呼吸はつけたままにでき、タップすると 1 回だけ跳ねる。
// 規則（案・仮）は docs/art/ANIMATION_SPEC.md の 3。減らす設定では CSS 側で動きを付けない。
export default function CharacterMotion({
  id,
  breathe = false,
  hop = false,
  sizes = "160px",
}: {
  id: CharacterId;
  breathe?: boolean;
  hop?: boolean;
  sizes?: string;
}) {
  const [hopping, setHopping] = useState(false);
  const name = CHARACTERS[id].name;

  const content = (
    <span className={`${styles.hopper} ${hopping ? styles.hopping : ""}`} onAnimationEnd={() => setHopping(false)}>
      <CharacterImage id={id} className={styles.body} sizes={sizes} />
    </span>
  );

  if (!hop) {
    return <span className={`${styles.stage} ${breathe ? styles.breathe : ""}`}>{content}</span>;
  }
  return (
    <button
      type="button"
      className={`${styles.stage} ${breathe ? styles.breathe : ""}`}
      aria-label={`${name}（タップすると跳ねます）`}
      onClick={() => {
        // 跳ねている間の連打は積み上げない
        if (!hopping) setHopping(true);
      }}
    >
      {content}
    </button>
  );
}
