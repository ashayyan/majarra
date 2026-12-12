/** P12-M1b: remembered files are read again on use, as outside text, and a moved file is not followed. */
import { describe, expect, it } from 'vitest';
import { ATTACH_FILE_BYTES_MAX } from '@majarra/shared';
import { botFileThere, readBotFiles, type BotFileFs } from '../../src/bots/bot-file-reader.js';

const enc = (s: string) => new TextEncoder().encode(s);

function fakeFs(files: Record<string, { bytes?: Uint8Array; link?: true; size?: number; locked?: true }>): BotFileFs & { reads: string[] } {
  const reads: string[] = [];
  return {
    reads,
    lstat: async (p) => {
      const f = files[p];
      if (!f) throw Object.assign(new Error('gone'), { code: 'ENOENT' });
      return { isFile: () => !f.link, isSymbolicLink: () => f.link === true, size: f.size ?? f.bytes?.byteLength ?? 0 };
    },
    readFile: async (p) => {
      reads.push(p);
      const f = files[p];
      if (!f || f.locked) throw new Error('locked');
      return f.bytes ?? new Uint8Array();
    },
  };
}

const ref = (id: string, name: string, path = `/w/${name}`) => ({ id, name, path });

describe('readBotFiles', () => {
  it('reads every file now, as one quoted piece of outside text', async () => {
    const fs = fakeFs({ '/w/a.md': { bytes: enc('Alpha') }, '/w/b.txt': { bytes: enc('Beta') } });
    const r = await readBotFiles([ref('1', 'a.md'), ref('2', 'b.txt')], fs);
    expect(r).toEqual({
      context: { source: '2 files the person keeps for this bot', text: 'File: a.md\nAlpha\n\nFile: b.txt\nBeta' },
      missing: [],
      unreadable: [],
    });
  });

  it('reads the file as it is today, so a changed file gives its new words', async () => {
    const files = { '/w/a.md': { bytes: enc('Old') } };
    const fs = fakeFs(files);
    expect((await readBotFiles([ref('1', 'a.md')], fs)).context?.text).toContain('Old');
    files['/w/a.md'] = { bytes: enc('New') };
    expect((await readBotFiles([ref('1', 'a.md')], fs)).context?.text).toContain('New');
  });

  it('names a moved file or a link as missing, and never reads it', async () => {
    const fs = fakeFs({ '/w/link.md': { link: true, bytes: enc('secret') } });
    const r = await readBotFiles([ref('1', 'gone.md'), ref('2', 'link.md')], fs);
    expect(r).toEqual({ context: null, missing: ['1', '2'], unreadable: [] });
    expect(fs.reads).toEqual([]);
    expect(await botFileThere('/w/link.md', fs)).toBe(false);
    expect(await botFileThere('/w/gone.md', fs)).toBe(false);
  });

  it('skips a file too large or not text, and reads the rest', async () => {
    const fs = fakeFs({
      '/w/big.txt': { size: ATTACH_FILE_BYTES_MAX + 1 },
      '/w/pic.png': { bytes: new Uint8Array([137, 80, 78, 71]) },
      '/w/lock.md': { bytes: enc('x'), locked: true },
      '/w/ok.md': { bytes: enc('Fine') },
    });
    const r = await readBotFiles([ref('1', 'big.txt'), ref('2', 'pic.png'), ref('3', 'lock.md'), ref('4', 'ok.md')], fs);
    expect(r.unreadable).toEqual(['1', '2', '3']);
    expect(r.context).toEqual({ source: 'a file the person keeps for this bot', text: 'File: ok.md\nFine' });
    expect(fs.reads).not.toContain('/w/big.txt');
  });
});
