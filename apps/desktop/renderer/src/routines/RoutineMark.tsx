import { LineIcon } from '../icons/LineIcon';
import { Planet } from '../planets/Planet';
import type { PlanetColor } from '../planets/looks';

/** What a routine wakes: a bot, a room, or nothing any more. */
export type RoutineTarget = { kind: 'bot'; color: PlanetColor } | { kind: 'room' } | { kind: 'none' };

/**
 * A routine's mark (P5-F4): the planet of the bot it wakes, or the room's icon. It never moves, and
 * dims while the routine is paused; the row's words say both.
 */
export function RoutineMark({ target, enabled = true, size = 34 }: { target: RoutineTarget; enabled?: boolean; size?: number }) {
  return (
    <span className="routine-mark" data-enabled={enabled} data-target={target.kind} aria-hidden="true">
      {target.kind === 'bot' ? (
        <Planet color={target.color} size={size} reducedMotion />
      ) : (
        <LineIcon name={target.kind === 'room' ? 'room' : 'time'} size={size > 40 ? 28 : 18} />
      )}
    </span>
  );
}
