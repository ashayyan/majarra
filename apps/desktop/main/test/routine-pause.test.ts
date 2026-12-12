import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Routine } from '@majarra/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openRoutinePause } from '../src/routine-pause.js';

/** P5-B6: the tray's Pause all routines turns every routine off and Resume turns the same ones back on. */
const dirs: string[] = [];
const dataDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'majarra-pause-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

type Mini = Pick<Routine, 'id' | 'name' | 'enabled' | 'botId' | 'roomId'>;

function fakeRoutines(rows: Mini[]) {
  const all = new Map(rows.map((r) => [r.id, { ...r }]));
  return {
    all,
    list: () => [...all.values()] as unknown as Routine[],
    update: vi.fn((id: string, patch: { enabled?: boolean }) => {
      const r = all.get(id);
      if (!r) throw new Error('ROUTINE_NOT_FOUND');
      if (patch.enabled !== undefined) r.enabled = patch.enabled;
      return r as unknown as Routine;
    }),
  };
}

const rows = (): Mini[] => [
  { id: 'r1', name: 'Morning news', enabled: true, botId: 'b1', roomId: null },
  { id: 'r2', name: 'Weekly report', enabled: false, botId: null, roomId: 'room1' },
  { id: 'r3', name: 'Inbox sweep', enabled: true, botId: 'b2', roomId: null },
];

describe('openRoutinePause (P5-B6)', () => {
  it('turns off every routine that was on, remembers which, and re-arms the scheduler', () => {
    const dir = dataDir();
    const routines = fakeRoutines(rows());
    const rearm = vi.fn();
    const audit = { record: vi.fn() };
    const pause = openRoutinePause({ dataDir: dir, routines, rearm, audit });
    expect(pause.paused()).toBe(false);
    expect(pause.pauseAll()).toBe(2);
    expect(pause.paused()).toBe(true);
    expect([...routines.all.values()].map((r) => r.enabled)).toEqual([false, false, false]);
    expect(rearm).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith({ kind: 'routine_change', botId: 'b1', roomId: null, summary: 'paused from the tray: Morning news' });
    const file = JSON.parse(readFileSync(path.join(dir, 'settings.json'), 'utf8')) as Record<string, unknown>;
    expect(file.pausedRoutines).toEqual(['r1', 'r3']);
  });

  it('turns back on only the routines it paused, after a restart too', () => {
    const dir = dataDir();
    const routines = fakeRoutines(rows());
    openRoutinePause({ dataDir: dir, routines, rearm: () => undefined }).pauseAll();
    routines.all.delete('r3');
    const later = openRoutinePause({ dataDir: dir, routines, rearm: () => undefined });
    expect(later.paused()).toBe(true);
    expect(later.resumeAll()).toBe(1);
    expect(later.paused()).toBe(false);
    expect(routines.all.get('r1')?.enabled).toBe(true);
    expect(routines.all.get('r2')?.enabled).toBe(false);
  });

  it('leaves alone a routine the person already turned back on in its editor', () => {
    const routines = fakeRoutines(rows());
    const pause = openRoutinePause({ dataDir: dataDir(), routines, rearm: () => undefined });
    pause.pauseAll();
    const first = routines.all.get('r1');
    if (first) first.enabled = true;
    routines.update.mockClear();
    expect(pause.resumeAll()).toBe(1);
    expect(routines.update).toHaveBeenCalledTimes(1);
    expect(routines.update).toHaveBeenCalledWith('r3', { enabled: true });
  });

  it('with nothing on, pauses nothing and does not show as paused', () => {
    const routines = fakeRoutines([{ id: 'r2', name: 'Off', enabled: false, botId: 'b', roomId: null }]);
    const pause = openRoutinePause({ dataDir: dataDir(), routines, rearm: () => undefined });
    expect(pause.pauseAll()).toBe(0);
    expect(pause.paused()).toBe(false);
  });
});
