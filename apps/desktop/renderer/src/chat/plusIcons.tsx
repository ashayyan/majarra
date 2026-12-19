/**
 * The composer's own small line icons (composer, 2026-12-19): 16 px, drawn with the text colour,
 * hidden from assistive tech (each sits beside its words).
 */
export type PlusIconName = 'file' | 'image' | 'folder' | 'link' | 'repo' | 'skill' | 'app' | 'picks' | 'code' | 'open' | 'search';

const PATHS: Readonly<Record<PlusIconName, string>> = {
  file: 'M4 1.5h5l3 3v10H4z M9 1.5v3h3',
  image: 'M2 3h12v10H2z M2 11l3.5-3.5 3 3 2-2L14 12 M10.5 6.25a1 1 0 1 0 0.01 0',
  folder: 'M1.5 4h5l1.5 1.5h6.5v7.5h-13z',
  link: 'M6.5 9.5l3-3 M7 4.5l1-1a2.5 2.5 0 0 1 3.5 3.5l-1 1 M9 11.5l-1 1a2.5 2.5 0 0 1-3.5-3.5l1-1',
  repo: 'M5 2.5v8 M5 10.5a1.75 1.75 0 1 0 0.01 0 M11 5.5a1.75 1.75 0 1 0 0.01 0 M5 2.5a1.25 1.25 0 1 0 0.01 0 M11 7.25c0 2.5-6 1.5-6 3.25',
  skill: 'M8 1.5l1.6 4.2 4.4.3-3.4 2.8 1.1 4.3L8 10.7l-3.7 2.4 1.1-4.3L2 6l4.4-.3z',
  app: 'M6 1.5v3 M10 1.5v3 M4 4.5h8v3a4 4 0 0 1-8 0z M8 11.5v3',
  picks: 'M2 4h7 M12 4h2 M2 12h2 M7 12h7 M10.5 2.5v3 M5.5 10.5v3',
  code: 'M5.5 4.5L2 8l3.5 3.5 M10.5 4.5L14 8l-3.5 3.5',
  open: 'M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z M8 6a2 2 0 1 0 0.01 0',
  search: 'M7 2.5a4.5 4.5 0 1 0 0.01 0 M10.5 10.5l3.5 3.5',
};

export function PlusIcon({ name }: { name: PlusIconName }) {
  return (
    <svg className="plus-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
      <path d={PATHS[name]} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
