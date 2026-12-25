import { useLayoutEffect, useRef, useState } from 'react';

type Draw = (tex: string, display: boolean) => Element | null;

/** Longer than this it stays as it was written: drawing it would hold the window up. */
const TEX_MAX = 5000;

let draw: Draw | null = null;
let loading: Promise<void> | null = null;
const load = (): Promise<void> =>
  (loading ??= import('./formula').then((m) => {
    draw = m.drawFormula;
  }));

/** A formula: as it was written until it is drawn, and for good where the TeX is wrong. */
export function Formula({ tex, source, display = false }: { tex: string; source: string; display?: boolean }) {
  const box = useRef<HTMLSpanElement>(null);
  const [state, setState] = useState<'source' | 'drawn' | 'wide'>('source');
  useLayoutEffect(() => {
    let live = true;
    const show = () => {
      const el = box.current;
      if (!live || !el) return;
      const drawn = tex.length <= TEX_MAX ? (draw?.(tex, display) ?? null) : null;
      el.replaceChildren(...(drawn ? [drawn] : []));
      setState(!drawn ? 'source' : display && el.scrollWidth > el.clientWidth ? 'wide' : 'drawn');
    };
    if (draw) show();
    // One that could not be loaded reads as it was written.
    else void load().then(show, () => undefined);
    return () => {
      live = false;
    };
  }, [tex, display]);
  return (
    <>
      {/* A wide one scrolls, so it can be reached and scrolled from the keyboard. */}
      <span ref={box} className="msg-math" data-display={display ? '' : undefined} hidden={state === 'source'} tabIndex={state === 'wide' ? 0 : undefined} />
      {state === 'source' && <code dir="ltr">{source}</code>}
    </>
  );
}
