import type { CSSProperties } from 'react';
import { lettermark, tintable } from './galleryModel';
import { GALLERY_LOGOS } from './logos';

type Style = CSSProperties & Record<`--${string}`, string>;

/** An app's mark in the text colour, its brand colour under the pointer, or its letters when none is bundled. */
export function AppLogo({ id, name }: { id: string | null; name: string }) {
  const logo = id === null ? undefined : GALLERY_LOGOS[id];
  if (!logo) {
    return (
      // Drawn from an attribute: it is a mark, and not part of the words that name a row.
      <span className="gallery-logo gallery-letter" aria-hidden="true" data-letters={lettermark(name)} />
    );
  }
  const tint = tintable(logo.hex);
  return (
    <span className="gallery-logo" aria-hidden="true" style={tint ? ({ '--brand': `#${logo.hex}` } as Style) : undefined}>
      <svg className="gallery-logo-mark" viewBox="0 0 24 24" focusable="false">
        <path d={logo.path} />
      </svg>
      {tint && (
        <svg className="gallery-logo-tint" viewBox="0 0 24 24" focusable="false" data-tint="true">
          <path d={logo.path} />
        </svg>
      )}
    </span>
  );
}
