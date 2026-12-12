import { describe, expect, it } from 'vitest';
import { IPC_CHANNEL_NAMES } from '../src/channels.js';
import { parseIpcRequest } from '../src/ipc.js';
import { PRIVATE_DATA_KINDS } from '../src/public-check.js';

describe('Public channel check schemas (P12-L9)', () => {
  it('has the channel, taking only an approval id', () => {
    expect(IPC_CHANNEL_NAMES).toContain('approval.privateCheck');
    expect(parseIpcRequest('approval.privateCheck', { approvalId: 'ap-1' }).ok).toBe(true);
    expect(parseIpcRequest('approval.privateCheck', { approvalId: 'ap-1', text: 'x' }).ok).toBe(false);
    expect(PRIVATE_DATA_KINDS).toEqual(['email', 'phone', 'card', 'iban', 'secret', 'id_number']);
  });
});
