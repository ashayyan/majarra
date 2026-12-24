/** What models can do, in the mock bridge (package 6). */
import { answer, fields, type MockPackage } from './packages';

const THREAD = '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e01';
const TOOLS = {
  tools: [
    { id: 'claude', name: 'Claude Code', state: 'installed', line: 'npm install -g @anthropic-ai/claude-code', updateLine: 'claude update', needs: 'node', page: 'https://code.claude.com/docs/en/setup' },
    { id: 'codex', name: 'Codex', state: 'missing', line: 'npm install -g @openai/codex', updateLine: null, needs: 'node', page: 'https://developers.openai.com/codex/cli' },
    { id: 'cursor', name: 'Cursor', state: 'unknown', line: null, updateLine: null, needs: null, page: 'https://cursor.com/cli' },
  ],
};
const SOURCES = [
  { n: 1, url: 'https://example.com/prices', title: 'What a small shop pays for boxes', site: 'example.com', readAt: '2026-12-24T09:00:00.000Z' },
  { n: 2, url: 'https://example.org/guide', title: 'A guide to packing', site: 'example.org', readAt: '2026-12-24T09:01:00.000Z' },
];
const PROVIDERS = [
  { id: 'openai', connected: true, models: ['gpt-image-1'] },
  { id: 'xai', connected: false, models: [] },
];

export const createModelMock: MockPackage = () => {
  const tools = structuredClone(TOOLS.tools);
  let key = false;
  let chosen: { provider: string; model: string } | null = null;
  let voice = { voice: null as unknown, rate: 1 as unknown };
  const pictures = () => answer({ providers: PROVIDERS, chosen });
  return (channel, payload) => {
    const p = fields(payload);
    switch (channel) {
      case 'engine.abilities':
        return answer({ files: true, commands: true, pictures: 'yes', research: true, makePictures: chosen !== null });
      case 'toolInstall.list':
        return answer({ tools });
      case 'toolInstall.start': {
        const tool = tools.find((x) => x.id === p.id);
        const line = p.action === 'update' ? tool?.updateLine : tool?.line;
        if (!tool || !line) return answer({ ok: false, problem: 'not_offered' });
        if (line !== p.line) return answer({ ok: false, problem: 'changed' });
        tool.state = 'installed';
        return answer({ ok: true });
      }
      case 'research.status':
        return answer({ key });
      case 'research.pasteKey':
        key = true;
        return answer({ ok: true });
      case 'research.removeKey':
        key = false;
        return answer({ key });
      case 'research.sources':
        return answer({ sources: p.threadId === THREAD ? SOURCES : [] });
      case 'pictures.status':
        return pictures();
      case 'pictures.set':
        chosen = p.off === true ? null : { provider: String(p.provider), model: String(p.model) };
        return pictures();
      case 'settings.getReadAloud':
        return answer(voice);
      case 'settings.setReadAloud':
        voice = { voice: p.voice, rate: p.rate };
        return answer(voice);
      default:
        return undefined;
    }
  };
};
