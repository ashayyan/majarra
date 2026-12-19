/**
 * The Majarra mark: the jeem's bowl curling around a hot ember. One tapered calligraphic
 * stroke descends into the bowl; the ember dot sits nested off centre, like the letter's نقطة.
 * Drawn at 32x32; scale comes from width/height or the parent's font box.
 */
export interface JeemMarkProps {
  /** CSS px per side. Default 32. */
  size?: number;
  className?: string;
}

export const JEEM_BODY =
  'M5 9Q9 2 16 5L28 10L27 14C15 13 7 17 8 22Q9 28 27 23C22 31 6 32 4 23Q2 15 17 11L12 9Q9 8 5 9Z';
export const JEEM_EMBER = { cx: 17.8, cy: 19.4, r: 3.2 } as const;

export function JeemMark({ size = 32, className }: JeemMarkProps) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
    >
      <path className="jeem-body" fill="var(--primary)" d={JEEM_BODY} />
      <circle className="jeem-ember" fill="var(--gold)" cx={JEEM_EMBER.cx} cy={JEEM_EMBER.cy} r={JEEM_EMBER.r} />
    </svg>
  );
}
