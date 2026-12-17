import { describe, expect, it } from 'vitest';
import {
  DEFAULT_UPDATE_SETTINGS,
  IPC_PUSH_CHANNEL_NAMES,
  UPDATES_CHANGED_CHANNEL,
  UPDATE_CHANNELS,
  UPDATE_CHECK_INTERVAL_MS,
  isNewerRelease,
  parseIpcRequest,
  releasePageUrl,
  updateResponseSchemas,
  updatesChangedSchema,
} from '../src/index.js';

describe('P5-B3 updates: shared shapes', () => {
  it('is on by default (2026-12-17: automatic updates) and checks every 6 hours', () => {
    expect(DEFAULT_UPDATE_SETTINGS).toEqual({ check: true });
    expect(UPDATE_CHECK_INTERVAL_MS).toBe(6 * 60 * 60 * 1000);
  });

  it('has six channels, and none takes an address or a version from the renderer', () => {
    expect([...UPDATE_CHANNELS].sort()).toEqual([
      'updates.checkNow',
      'updates.later',
      'updates.openPage',
      'updates.restart',
      'updates.setCheck',
      'updates.status',
    ]);
    expect(parseIpcRequest('updates.restart', {}).ok).toBe(true);
    expect(parseIpcRequest('updates.restart', { version: '9.9.9' }).ok).toBe(false);
    expect(parseIpcRequest('updates.later', {}).ok).toBe(true);
    expect(parseIpcRequest('updates.later', { path: 'C:/x.exe' }).ok).toBe(false);
    expect(parseIpcRequest('updates.openPage', {}).ok).toBe(true);
    expect(parseIpcRequest('updates.openPage', { url: 'https://example.com' }).ok).toBe(false);
    expect(parseIpcRequest('updates.checkNow', { version: '9.9.9' }).ok).toBe(false);
    expect(parseIpcRequest('updates.setCheck', { check: true }).ok).toBe(true);
    expect(parseIpcRequest('updates.setCheck', { check: 'yes' }).ok).toBe(false);
  });

  it('answers with a version as the latest, a beta included, and the mode, progress and notice', () => {
    const status = { check: true, state: 'available', mode: 'notify', current: '0.1.0', latest: '0.2.0', progress: null, notice: false, checkedAt: 1 };
    const schema = updateResponseSchemas['updates.status'];
    expect(schema.safeParse(status).success).toBe(true);
    expect(schema.safeParse({ ...status, latest: '0.2.0-beta.1' }).success).toBe(true);
    expect(schema.safeParse({ ...status, latest: 'v0.2.0' }).success).toBe(false);
    expect(schema.safeParse({ ...status, current: '0.2.0-beta.1' }).success).toBe(true);
    expect(schema.safeParse({ ...status, mode: 'auto', state: 'downloading', progress: 40 }).success).toBe(true);
    expect(schema.safeParse({ ...status, mode: 'auto', state: 'downloading', progress: 140 }).success).toBe(false);
    expect(schema.safeParse({ ...status, mode: 'auto', state: 'ready', notice: true }).success).toBe(true);
    expect(schema.safeParse({ ...status, mode: 'silent' }).success).toBe(false);
    expect(updateResponseSchemas['updates.restart'].safeParse({ restarting: true }).success).toBe(true);
    expect(updatesChangedSchema.safeParse(status).success).toBe(true);
    expect(IPC_PUSH_CHANNEL_NAMES).toContain(UPDATES_CHANGED_CHANNEL);
  });

  it('compares versions, with a pre-release build older than its release', () => {
    expect(isNewerRelease('0.2.0', '0.1.9')).toBe(true);
    expect(isNewerRelease('1.0.0', '0.99.99')).toBe(true);
    expect(isNewerRelease('0.10.0', '0.9.0')).toBe(true);
    expect(isNewerRelease('0.2.0', '0.2.0')).toBe(false);
    expect(isNewerRelease('0.1.0', '0.2.0')).toBe(false);
    expect(isNewerRelease('0.2.0', '0.2.0-beta.1')).toBe(true);
    expect(isNewerRelease('0.2.0-beta.2', '0.1.0')).toBe(false);
    expect(isNewerRelease('not-a-version', '0.1.0')).toBe(false);
    expect(isNewerRelease('0.2.0', 'garbage')).toBe(false);
  });

  it('builds the release page on Majarra’s own repository, and only for a released version', () => {
    expect(releasePageUrl('0.2.0')).toBe('https://github.com/ashayyan/majarra/releases/tag/v0.2.0');
    expect(releasePageUrl('0.2.0-beta.1')).toBeNull();
    expect(releasePageUrl('0.2.0/../../evil')).toBeNull();
  });
});
