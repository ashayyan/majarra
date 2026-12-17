/**
 * UX-11, STYLE.md §7: the line icons for controls. 16px, 1.5px stroke, round joins, drawn in
 * the text colour (currentColor). Pixel icons stay for brand moments only. Decorative: the
 * button that holds one carries the name (aria-label and title with the same words).
 */
const PATHS = {
  // A push pin: head, body and needle.
  pin: 'M9.5 2.5l4 4M10.5 3.5L7 7l-3 .5 4.5 4.5.5-3 3.5-3.5M6.25 9.75L2.5 13.5',
  edit: 'M11 2.5l2.5 2.5L6 12.5H3.5V10z',
  more: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
  plus: 'M8 3v10M3 8h10',
  close: 'M4 4l8 8M12 4l-8 8',
} as const;

export type LineIconName = keyof typeof PATHS;

export function LineIcon({ name, filled = false }: { name: LineIconName; filled?: boolean }) {
  return (
    <svg
      className="line-icon"
      data-icon={name}
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={name === 'more' ? 2.5 : 1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
