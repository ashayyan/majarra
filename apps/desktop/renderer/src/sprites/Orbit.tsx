import { Children, type CSSProperties, type ReactNode } from 'react';
import { orbitRing } from './art';
import { motionStyle, useReducedMotion } from './motion';
import { Pixels, wholeScale } from './Pixels';

export interface OrbitProps {
  /** Ring radius in art px. */
  radius: number;
  scale?: number;
  /** What sits in the middle: the user's sun (Suhail). */
  center?: ReactNode;
  /** Bodies on the ring (planets), spread evenly. */
  children?: ReactNode;
  /**
   * How far a body reaches from its point on the ring, in CSS px. The box makes room for it on
   * every side and clips there. Default: half a planet frame at the orbit's scale (12 art px).
   */
  reach?: number;
  /** Start angle of the first body in degrees, 0 = the +x side (as on the brand board). */
  startAngle?: number;
  /** false keeps it still: at most one orbit layer animates per screen (BRAND.md §6). */
  spinning?: boolean;
  reducedMotion?: boolean;
  className?: string;
}

/**
 * Dotted stepped orbit: one turn per 24 s in 48 steps, turning with the reading direction.
 * Bodies counter-turn so they stay upright and keep their top-left light.
 */
export function Orbit({
  radius,
  scale = 4,
  center,
  children,
  startAngle = 0,
  reach,
  spinning = true,
  reducedMotion,
  className,
}: OrbitProps) {
  const still = useReducedMotion(reducedMotion) || !spinning;
  const s = wholeScale(scale);
  const r = Math.max(4, Math.round(radius));
  const ring = 2 * r + 8;
  const pad = Math.max(Math.round(reach ?? 12 * s), 4 * s);
  const box = 2 * r * s + 2 * pad;
  const bodies = Children.toArray(children);
  const size: CSSProperties = { inlineSize: `${box}px`, blockSize: `${box}px` };

  return (
    <div className={['sprite', 'sprite-orbit', className ?? ''].filter(Boolean).join(' ')} style={size}>
      <svg
        className="sprite-orbit__ring"
        data-part="ring"
        width={ring * s}
        height={ring * s}
        viewBox={`0 0 ${ring} ${ring}`}
        shapeRendering="crispEdges"
        aria-hidden="true"
        focusable="false"
      >
        <Pixels pixels={orbitRing(r + 3.5, r)} />
      </svg>
      {center !== undefined && (
        <div className="sprite-orbit__center" data-part="center">
          {center}
        </div>
      )}
      {bodies.length > 0 && (
        <div className="sprite-orbit__arm sprite-anim" data-motion="orbit" style={motionStyle(still)}>
          {bodies.map((body, i) => {
            const a = ((startAngle + (360 * i) / bodies.length) * Math.PI) / 180;
            // Whole art px from the centre; `|| 0` turns -0 into 0.
            const x = Math.round(r * Math.cos(a)) * s || 0;
            const y = Math.round(r * Math.sin(a)) * s || 0;
            return (
              <div key={i} className="sprite-orbit__slot" data-part="slot" style={{ transform: `translate(${x}px, ${y}px)` }}>
                <div
                  className="sprite-orbit__body sprite-anim"
                  data-motion="orbit-counter"
                  style={motionStyle(still)}
                >
                  {body}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
