// 新LP用の小さな図解（インライン SVG・2D。外部素材は使わない）。
// すべて開発中の企画のイメージで、実際の製品画面ではない。

type Props = { className?: string };

/** カギ（タオルの撮影から生まれる、ダンジョンのカギ。絵として描いたもので、撮った写真ではない） */
export function KeyIllustration({ className }: Props) {
  return (
    <svg viewBox="0 0 120 120" className={className} role="img" aria-label="ダンジョンのカギのイラスト（開発中の企画）">
      <g stroke="#5b3f33" strokeWidth="4" strokeLinejoin="round" strokeLinecap="round">
        <path d="M22 18 L26 8 L30 18 M12 28 L4 26 M14 14 L8 8" fill="none" stroke="#f4c542" strokeWidth="3.5" />
        <circle cx="42" cy="42" r="24" fill="#ffd35c" />
        <circle cx="42" cy="42" r="10" fill="#fff6de" />
        <path d="M58 58 L100 100" fill="none" strokeWidth="14" stroke="#5b3f33" />
        <path d="M58 58 L100 100" fill="none" strokeWidth="7" stroke="#ffd35c" />
        <path d="M82 82 L94 70 M92 92 L104 80" fill="none" strokeWidth="9" stroke="#5b3f33" />
        <path d="M82 82 L94 70 M92 92 L104 80" fill="none" strokeWidth="4" stroke="#ffd35c" />
      </g>
      <circle cx="34" cy="34" r="4" fill="#fff" opacity="0.9" />
    </svg>
  );
}

/** ダンジョンの扉（開いて、光がもれている） */
export function DoorIllustration({ className }: Props) {
  return (
    <svg viewBox="0 0 120 130" className={className} role="img" aria-label="ひらく扉のイラスト（開発中の企画）">
      <g stroke="#5b3f33" strokeWidth="4" strokeLinejoin="round">
        <path d="M14 122 V46 Q14 10 60 10 Q106 10 106 46 V122 Z" fill="#8a6d5d" />
        <path d="M26 122 V48 Q26 22 60 22 Q94 22 94 48 V122 Z" fill="#fff3c4" />
        <path d="M26 122 V48 Q26 22 44 22 L44 122 Z" fill="#b8854f" />
        <path d="M44 22 L26 30 V122 L44 122 Z" fill="#a4733f" />
      </g>
      <g fill="#fff" opacity="0.85">
        <circle cx="70" cy="62" r="3" />
        <circle cx="84" cy="84" r="2.4" />
        <circle cx="62" cy="96" r="2" />
      </g>
      <circle cx="38" cy="78" r="3.5" fill="#ffd35c" stroke="#5b3f33" strokeWidth="2.5" />
    </svg>
  );
}

/** パシャッ（撮影の効果線） */
export function FlashBurst({ className }: Props) {
  return (
    <svg viewBox="0 0 80 80" className={className} aria-hidden="true">
      <g stroke="#f4a62a" strokeWidth="6" strokeLinecap="round">
        <path d="M40 6 V20 M40 60 V74 M6 40 H20 M60 40 H74 M16 16 L26 26 M54 54 L64 64 M64 16 L54 26 M26 54 L16 64" />
      </g>
    </svg>
  );
}

/** 矢印（コマとコマのつなぎ） */
export function ArrowRight({ className }: Props) {
  return (
    <svg viewBox="0 0 40 24" className={className} aria-hidden="true">
      <path d="M3 12 H30 M22 4 L32 12 L22 20" fill="none" stroke="#b33d26" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** 湯気（ゆるやかな曲線。飾り） */
export function Steam({ className }: Props) {
  return (
    <svg viewBox="0 0 60 120" className={className} aria-hidden="true">
      <g fill="none" stroke="#ffffff" strokeLinecap="round" strokeWidth="7" strokeOpacity="0.34">
        <path d="M30 116 C10 96 50 80 30 58 C14 40 44 28 30 6" />
      </g>
    </svg>
  );
}
