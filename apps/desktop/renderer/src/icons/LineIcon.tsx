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
  // Three bars: the rail drawer under 720px.
  menu: 'M3 4.5h10M3 8h10M3 11.5h10',
  // A magnifier.
  search: 'M7 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM10 10l3 3',
  // A speech bubble: new chat.
  chat: 'M3 4h10v6H7l-3 2.5V8H3z',
  // A return arrow: continue the last chat.
  resume: 'M6 3.5L3 6.5l3 3M3 6.5h8a3 3 0 0 1 0 6H7',
  // A chevron that points down (sections, drawers).
  chevron: 'M4.5 6L8 9.5 11.5 6',
  // A small clock face.
  time: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM8 5v3.2l2.2 1.3',
  // Three bars: usage and spend.
  bars: 'M3.5 12.5V9M8 12.5V5M12.5 12.5V7',
  // A cup: trophies.
  trophy:
    'M5 3h6v3a3 3 0 0 1-6 0zM5 4.5H3.5a1.5 1.5 0 0 0 1.5 1.5M11 4.5h1.5A1.5 1.5 0 0 1 11 6M8 9v2.5M5.5 13h5M6 11.5h4',
  // A chain link: connected apps.
  conn: 'M6.5 9.5l3-3M4.9 7.4L3.4 8.9a2.5 2.5 0 0 0 3.6 3.6l1.5-1.5M11.1 8.6l1.5-1.5A2.5 2.5 0 0 0 9 3.5L7.5 5',
  // A cog: settings.
  gear: 'M8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8 2v1.5M8 12.5V14M13.4 4.9l-1.1.6M9.7 10.5l1.1.6M2.6 4.9l1.1.6M6.3 10.5l-1.1.6',
} as const;

export type LineIconName = keyof typeof PATHS;

export function LineIcon({
  name,
  filled = false,
  className,
}: {
  name: LineIconName;
  filled?: boolean;
  className?: string;
}) {
  return (
    <svg
      className={`line-icon${className ? ` ${className}` : ''}`}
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
