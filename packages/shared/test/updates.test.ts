import { describe, expect, it } from 'vitest';
import {
  DEFAULT_UPDATE_SETTINGS,
  UPDATE_CHANNELS,
  isNewerRelease,
  parseIpcRequest,
  releasePageUrl,
  updateResponseSchemas,
} from '../src/index.js';

describe('P5-B3 update check: shared shapes', () => {
  it('is off by default', () => {
    expect(DEFAULT_UPDATE_SETTINGS).toEqual({ check: false });
  });

  it('has four channels, and none takes an address or a version from the renderer', () => {
    expect([...UPDATE_CHANNELS].sort()).toEqual(['updates.checkNow', 'updates.openPage', 'updates.setCheck', 'updates.status']);
    expect(parseIpcRequest('updates.openPage', {}).ok).toBe(true);
    expect(parseIpcRequest('updates.openPage', { url: 'https://example.com' }).ok).toBe(false);
    expect(parseIpcRequest('updates.checkNow', { version: '9.9.9' }).ok).toBe(false);
    expect(parseIpcRequest('updates.setCheck', { check: true }).ok).toBe(true);
    expect(parseIpcRequest('updates.setCheck', { check: 'yes' }).ok).toBe(false);
  });

  it('only answers with a released version as the latest', () => {
    const status = { check: true, state: 'available', current: '0.1.0', latest: '0.2.0', checkedAt: 1 };
    expect(updateResponseSchemas['updates.status'].safeParse(status).success).toBe(true);
    expect(updateResponseSchemas['updates.status'].safeParse({ ...status, latest: '0.2.0-beta.1' }).success).toBe(false);
    expect(updateResponseSchemas['updates.status'].safeParse({ ...status, latest: 'v0.2.0' }).success).toBe(false);
    expect(updateResponseSchemas['updates.status'].safeParse({ ...status, current: '0.2.0-beta.1' }).success).toBe(true);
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
