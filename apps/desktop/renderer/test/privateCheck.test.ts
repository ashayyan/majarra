import { describe, expect, it } from 'vitest';
import { readPrivateKinds } from '../src/approval/privateCheck';

describe('readPrivateKinds (P12-L9)', () => {
  it('reads only known kinds, once each', () => {
    expect(readPrivateKinds({ kinds: ['email', 'card'] })).toEqual(['email', 'card']);
    expect(readPrivateKinds({ kinds: [] })).toEqual([]);
    expect(readPrivateKinds({ kinds: ['email', 'email'] })).toBeNull();
    expect(readPrivateKinds({ kinds: ['address'] })).toBeNull();
    expect(readPrivateKinds({ kinds: ['email'], text: 'sara@example.com' })).toBeNull();
    expect(readPrivateKinds(null)).toBeNull();
  });
});
