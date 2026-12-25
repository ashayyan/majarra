import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react';
import type { BotSummary, OnboardingStep } from '../bridge';
import { bodyAt, nextStepIn, ORBIT_LEAN, skyGeometry, skyStars, sunFrom } from '../galaxy/layout';
import { useT } from '../i18n';
import { Planet } from '../planets/Planet';
import { Sun } from '../planets/Sun';

/** What the sky is drawn for until it is measured (and in tests, where nothing is). */
const WINDOW = { width: 1200, height: 800 };
const SYSTEM = { width: 760, height: 500 };
/** From this width the words stand beside the sky (onboarding.css). */
const WIDE = 980;

function useSize(ref: RefObject<HTMLElement | null>, first: { width: number; height: number }) {
  const [size, setSize] = useState(first);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const read = () => {
      const width = Math.round(el.offsetWidth);
      const height = Math.round(el.offsetHeight);
      if (width > 0 && height > 0) setSize((old) => (old.width === width && old.height === height ? old : { width, height }));
    };
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref]);
  return size;
}

/** Beside words the stars thin out toward them, so no dot sits between two letters. */
function thinned(stars: string, width: number): string {
  if (width < WIDE) return stars;
  return stars.replace(/M([\d.]+) ([\d.]+)h0/g, (star, x: string, y: string) => {
    const open = (Number(x) - 540) / 380;
    // The star's own place decides, so the same window always shows the same stars.
    return (Number(x) * 7.13 + Number(y) * 3.71) % 1 < open ? star : '';
  });
}

/** How long the orbits have turned, in whole steps; the style glides between two of them. */
function useTurning(still: boolean): number {
  const [elapsed, setElapsed] = useState(0);
  const turned = useRef(0);
  useEffect(() => {
    if (still) return undefined;
    const from = performance.now() - turned.current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const next = () => {
      timer = setTimeout(
        () => {
          turned.current = performance.now() - from;
          setElapsed(turned.current);
          next();
        },
        Math.max(16, Math.ceil(nextStepIn(performance.now() - from)) + 1),
      );
    };
    next();
    return () => clearTimeout(timer);
  }, [still]);
  return still ? 0 : elapsed;
}

/**
 * The welcome's night sky. The person is the sun in it, alone at first; the first bot takes its
 * place when a plan is signed in, and the others when the person meets them. The words beside it
 * say all of this, so the whole picture is hidden from a screen reader.
 */
export function OnboardingSky({ step, bots, still }: { step: OnboardingStep; /** The bots in the sky at this step. */ bots: readonly BotSummary[]; still: boolean; }) {
  const t = useT();
  const sky = useRef<HTMLDivElement>(null);
  const system = useRef<HTMLDivElement>(null);
  const windowSize = useSize(sky, WINDOW);
  const { width, height } = useSize(system, SYSTEM);
  // Places are kept for a starter team, so the first bot does not move when the others arrive.
  const places = Math.max(3, bots.length);
  const g = useMemo(() => skyGeometry(width, height, places), [width, height, places]);
  const stars = useMemo(() => {
    const all = skyStars(skyGeometry(windowSize.width, windowSize.height, 0));
    return { haze: thinned(all.haze, windowSize.width), dust: thinned(all.dust, windowSize.width), bright: thinned(all.bright, windowSize.width) };
  }, [windowSize]);
  const elapsed = useTurning(still);

  return (
    <div ref={sky} className="onb-sky" data-step={step} aria-hidden="true">
      <svg className="onb-stars" width={windowSize.width} height={windowSize.height}>
        <path className="galaxy-haze" d={stars.haze} />
        <path className="galaxy-dust" d={stars.dust} />
        <path className="galaxy-star" d={stars.bright} />
      </svg>
      <div ref={system} className="onb-system" data-small={g.planet <= 60 || undefined}>
        <svg className="onb-orbits" width={g.width} height={g.height}>
          <g transform={`rotate(${(ORBIT_LEAN * 180) / Math.PI} ${g.cx} ${g.cy})`}>
            {g.rings.map((ring, i) => (
              <ellipse key={i} className="galaxy-orbit" cx={g.cx} cy={g.cy} rx={ring.rx} ry={ring.ry} />
            ))}
          </g>
        </svg>
        <div className="onb-at" style={at(g.cx, g.cy)}>
          <span className="onb-sun">
            <Sun size={g.planet > 60 ? 36 : 24} glow />
          </span>
          <span className="onb-name onb-you">{t('galaxyYou')}</span>
        </div>
        {bots.map((bot, i) => {
          const slot = g.slots[i];
          if (!slot) return null;
          const p = bodyAt(g, slot, elapsed);
          return (
            <div key={bot.id} className="onb-at onb-planet" style={at(p.x, p.y)}>
              <span className="onb-planet-in" style={{ '--i': i } as CSSProperties}>
                {/* A turn of its own: the sky under the welcome may show the same bot waiting. */}
                <Planet color={bot.avatar} id={`welcome:${bot.id}`} size={slot.size} sun={sunFrom(g, p)} reducedMotion={still} />
                <span className="onb-name">{bot.name}</span>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const at = (x: number, y: number) => ({ '--x': `${x}px`, '--y': `${y}px` }) as CSSProperties;
