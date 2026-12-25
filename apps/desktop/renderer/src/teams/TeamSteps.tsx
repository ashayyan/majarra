import { useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { followPointer } from '../boards/followPointer';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import type { PlanetColor } from '../planets/looks';
import { AddRole } from './AddRole';
import type { TeamRoleDraft, TeamRoleKind } from './model';
import { roleName, type RoleNote } from './roleWords';
import { RoleTile } from './RoleTile';
import { TEAM_ROLES_MAX, canMove, dropRole, moveEarlier, moveLater, putAlone, putBeside, stepsOf, type DropAt } from './teamDraft';

/** This near the edge of what scrolls, a drag scrolls it. */
const SCROLL_ZONE = 56;
/** How far from its start the role in the hand is held at most. */
const HELD_REACH = 200;
/** The part of a step's height, at its top and its bottom, that means "between the steps". */
const BETWEEN = 0.25;

interface Held {
  id: string;
  dx: number;
  dy: number;
  /** Where it goes when it is let go; null: where it already is. */
  at: DropAt | null;
}

interface TeamStepsProps {
  roles: readonly TeamRoleDraft[];
  look: (role: TeamRoleDraft) => { color: PlanetColor | null; worksAs?: string | undefined; working: boolean; note: RoleNote | null; pick: ReactNode };
  onMove: (roles: TeamRoleDraft[], roleId: string) => void;
  onOpen: (roleId: string) => void;
  onAdd: (kind: TeamRoleKind) => void;
  onRemove: (roleId: string) => void;
}

/** The box that scrolls the steps, else the page. */
function scrollerOf(el: HTMLElement): Element {
  for (let up = el.parentElement; up; up = up.parentElement) {
    const flow = getComputedStyle(up).overflowY;
    if ((flow === 'auto' || flow === 'scroll') && up.scrollHeight > up.clientHeight) return up;
  }
  return document.scrollingElement ?? document.documentElement;
}

/**
 * The team as a line of work, one step under another; roles of one step stand side by side. A role
 * is dragged between two steps or onto one, or moved with its menu or with Alt and the arrow keys:
 * the same four moves.
 */
export function TeamSteps({ roles, look, onMove, onOpen, onAdd, onRemove }: TeamStepsProps) {
  const t = useT();
  const root = useRef<HTMLOListElement>(null);
  const [held, setHeld] = useState<Held | null>(null);
  const [said, setSaid] = useState('');
  /** A drag that ends on the role's own button is not a press of it. */
  const dragged = useRef(false);
  const steps = stepsOf(roles);
  const placed = steps.flat().length;

  const move = (role: TeamRoleDraft, next: TeamRoleDraft[]) => {
    if (next === roles) return setSaid(t('teamNoFurther'));
    onMove(next, role.id);
    const now = stepsOf(next);
    const at = now.findIndex((step) => step.some((r) => r.id === role.id));
    const beside = (now[at] ?? []).filter((r) => r.id !== role.id).map((r) => roleName(t, r));
    setSaid(fillTemplate(t(beside.length > 0 ? 'teamMovedBeside' : 'teamMoved'), { role: roleName(t, role), n: String(at + 1), others: beside.join(', ') }));
  };

  /** What letting go at this height would do. */
  const whereAt = (y: number, id: string): DropAt | null => {
    const rows = [...(root.current?.querySelectorAll('[data-step]') ?? [])].map((el) => el.getBoundingClientRect());
    const at = ((): DropAt => {
      for (const [i, row] of rows.entries()) {
        const edge = row.height * BETWEEN;
        if (y < row.top + edge) return { before: i };
        const first = steps[i]?.[0];
        if (y <= row.bottom - edge && first) return { beside: first.id };
      }
      return { before: rows.length };
    })();
    return dropRole(roles, id, at) === roles ? null : at;
  };

  const grab = (e: ReactPointerEvent, role: TeamRoleDraft) => {
    const on = e.target as Element;
    // A finger on the words scrolls the page; it drags by the planet.
    if (e.button !== 0 || on.closest('.team-tile-pick, .team-tile-menu') || (e.pointerType === 'touch' && !on.closest('.team-tile-planet')) || !root.current) return;
    dragged.current = false;
    const box = scrollerOf(root.current);
    const start = { x: e.clientX, y: e.clientY, top: box.scrollTop };
    let point = { x: e.clientX, y: e.clientY };
    let frame = 0;
    // In the hand it is short, so it comes along to a pointer far from its start.
    const shift = Math.max(0, e.clientX - e.currentTarget.getBoundingClientRect().left - HELD_REACH);
    let now: Held = { id: role.id, dx: 0, dy: 0, at: null };
    const follow = () => {
      now = { id: role.id, dx: point.x - start.x + shift, dy: point.y - start.y + box.scrollTop - start.top, at: whereAt(point.y, role.id) };
      setHeld(now);
    };
    const scroll = () => {
      const page = box === document.scrollingElement || box === document.documentElement;
      const { top, bottom } = page ? { top: 0, bottom: window.innerHeight } : box.getBoundingClientRect();
      const by = point.y < top + SCROLL_ZONE ? point.y - top - SCROLL_ZONE : point.y > bottom - SCROLL_ZONE ? point.y - bottom + SCROLL_ZONE : 0;
      const was = box.scrollTop;
      if (by !== 0) box.scrollTop += Math.sign(by) * Math.min(14, Math.ceil(Math.abs(by) / 4));
      if (box.scrollTop !== was) follow();
      frame = requestAnimationFrame(scroll);
    };
    const end = () => {
      cancelAnimationFrame(frame);
      setHeld(null);
      dragged.current = true;
      setTimeout(() => (dragged.current = false));
    };
    followPointer(e, {
      onMove: (to) => {
        point = { x: to.clientX, y: to.clientY };
        if (frame === 0) frame = requestAnimationFrame(scroll);
        follow();
      },
      onDrop: () => {
        end();
        if (now.at) move(role, dropRole(roles, role.id, now.at));
      },
      onCancel: end,
    });
  };

  const onKeyDown = (e: KeyboardEvent, role: TeamRoleDraft) => {
    if (e.key === 'Delete') {
      e.preventDefault();
      if (placed > 1) onRemove(role.id);
      return;
    }
    if (!e.altKey) return;
    const by = { ArrowUp: moveEarlier, ArrowDown: moveLater, ArrowLeft: putBeside, ArrowRight: putAlone }[e.key];
    if (!by) return;
    e.preventDefault();
    move(role, by(roles, role.id));
  };

  const drop = held?.at ?? null;
  const target = (i: number): string | undefined => {
    if (drop === null) return undefined;
    if ('beside' in drop) return steps[i]?.some((r) => r.id === drop.beside) ? 'beside' : undefined;
    return drop.before === i ? 'before' : i === steps.length - 1 && drop.before === steps.length ? 'after' : undefined;
  };
  return (
    <>
      <ol ref={root} className="team-steps" data-arranging={held ? '' : undefined} aria-label={t('teamRoles')}>
        {steps.map((step, i) => (
          <li key={step[0]?.id} className="team-step" data-step={i + 1} data-drop={target(i)} data-many={step.length > 1 ? '' : undefined} aria-label={fillTemplate(t(step.length > 1 ? 'teamStepMany' : 'teamStepN'), { n: String(i + 1) })}>
            {step.length > 1 && (
              <p className="team-step-says" aria-hidden="true">
                {t('teamSideBySide')}
              </p>
            )}
            <div className="team-step-roles">
              {step.map((role) => {
                const can = canMove(roles, role.id);
                return (
                  <RoleTile
                    key={role.id}
                    role={role}
                    {...look(role)}
                    held={held?.id === role.id ? held : null}
                    onOpen={() => {
                      if (!dragged.current) onOpen(role.id);
                    }}
                    onKeyDown={(e) => onKeyDown(e, role)}
                    onPointerDown={(e) => grab(e, role)}
                    menu={[
                      { id: 'open', label: t('teamChange'), icon: 'edit', run: () => onOpen(role.id) },
                      { id: 'earlier', label: t('teamEarlier'), icon: 'up', disabled: !can.earlier, run: () => move(role, moveEarlier(roles, role.id)) },
                      { id: 'later', label: t('teamLater'), icon: 'down', disabled: !can.later, run: () => move(role, moveLater(roles, role.id)) },
                      can.alone
                        ? { id: 'alone', label: t('teamAlone'), icon: 'minus', run: () => move(role, putAlone(roles, role.id)) }
                        : { id: 'beside', label: t('teamBeside'), icon: 'panel', disabled: !can.beside, run: () => move(role, putBeside(roles, role.id)) },
                      { id: 'remove', label: t('teamRemove'), icon: 'trash', bad: true, disabled: placed < 2, run: () => onRemove(role.id) },
                    ]}
                  />
                );
              })}
            </div>
          </li>
        ))}
      </ol>
      {roles.length < TEAM_ROLES_MAX && <AddRole onAdd={onAdd} />}
      <p className="sr-only" aria-live="polite">
        {said}
      </p>
    </>
  );
}
