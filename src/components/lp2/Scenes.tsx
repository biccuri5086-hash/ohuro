// 新LP用の小さな図解（インライン SVG・2D）。背景・小物は所有者が作った絵（src/assets/lp2/）を使う。

type Props = { className?: string };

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
