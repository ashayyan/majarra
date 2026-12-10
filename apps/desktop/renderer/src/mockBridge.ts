import { BRIDGE_CHANNELS, type BridgeChannel, type MajarraBridge, type ThreadSummary } from './bridge';

/** Sample data for tests and the plain Vite dev page. Mixed Arabic and English titles on purpose. */
export const SAMPLE_THREADS: readonly ThreadSummary[] = Object.freeze([
  {
    id: '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e01',
    title: 'خطة إطلاق النسخة الأولى',
    createdAt: '2026-12-08T09:00:00.000Z',
    updatedAt: '2026-12-10T05:40:00.000Z',
  },
  {
    id: '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e02',
    title: 'Fix CI on Windows runner',
    createdAt: '2026-12-09T11:20:00.000Z',
    updatedAt: '2026-12-09T18:05:00.000Z',
  },
  {
    id: '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e03',
    title: 'مراجعة تصميم Suhail',
    createdAt: '2026-12-07T08:15:00.000Z',
    updatedAt: '2026-12-10T06:10:00.000Z',
  },
]);

export interface MockBridgeOptions {
  threads?: readonly ThreadSummary[];
  /** Make a channel answer with this main-side error code. */
  fail?: Partial<Record<BridgeChannel, string>>;
}

/**
 * Stand-in for window.majarra. Same channel list and the same { ok, data | error }
 * envelope as P0-B3's preload and router, including refusing unknown channels.
 */
export function createMockBridge(options: MockBridgeOptions = {}): MajarraBridge {
  const threads = options.threads ?? [];
  return Object.freeze({
    channels: BRIDGE_CHANNELS,
    invoke: async (channel: BridgeChannel, payload: unknown) => {
      if (!(BRIDGE_CHANNELS as readonly string[]).includes(channel)) {
        return { ok: false, error: { code: 'UNKNOWN_CHANNEL', message: 'Channel is not allowlisted' } };
      }
      const failCode = options.fail?.[channel];
      if (failCode) return { ok: false, error: { code: failCode, message: 'Request failed' } };
      switch (channel) {
        case 'app.ping': {
          const nonce = (payload as { nonce?: string } | undefined)?.nonce ?? null;
          return { ok: true, data: { pong: true, nonce, version: '0.0.0-mock' } };
        }
        case 'thread.list':
          return { ok: true, data: threads };
        default:
          return { ok: false, error: { code: 'NOT_IMPLEMENTED', message: 'Not implemented yet' } };
      }
    },
  }) as MajarraBridge;
}
