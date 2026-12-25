import type { Shell } from '../../src/policy/command-parse.js';
import type { JudgePlace, ScriptReader } from '../../src/policy/command-paths.js';

export const PC_JOB = 'C:\\Users\\me\\jobs\\site';
export const PC_OUT = 'C:\\work\\other';
export const pc = (shell: Shell): JudgePlace => ({
  kind: 'pc',
  shell,
  home: 'C:\\Users\\me',
  folder: PC_JOB,
  temp: ['C:\\Users\\me\\AppData\\Local\\Temp'],
  ownApp: ['C:\\Users\\me\\AppData\\Roaming\\Majarra', 'majarra', '4242'],
});
export const JOB = '/srv/site';
export const OUT = '/opt/other';
export const server: JudgePlace = { kind: 'server', shell: 'posix', home: '/home/me', folder: JOB, temp: ['/tmp'], ownApp: ['/home/me/.config/Majarra', '4242'] };

/** Files and links held in memory; on Windows paths are the same whatever their case and slashes. */
export function readerOf(files: Record<string, string>, links: Record<string, string> = {}, windows = false): ScriptReader {
  const key = (path: string): string => {
    const slashed = windows ? path.replace(/\\/g, '/').toLowerCase() : path;
    return slashed.split('/').reduce<string[]>((out, part) => (part === '..' ? out.slice(0, -1) : part === '.' ? out : [...out, part]), []).join('/').replace(/\/+/g, '/');
  };
  const texts = new Map(Object.entries(files).map(([path, text]) => [key(path), text]));
  const targets = new Map(Object.entries(links).map(([path, to]) => [key(path), to]));
  const real = (path: string): string => {
    let at = '';
    for (const part of (windows ? path.replace(/\\/g, '/') : path).split('/')) {
      if (part === '..') at = at.replace(/\/[^/]*$/, '');
      else if (part !== '' && part !== '.') at = at === '' && /^[A-Za-z]:$/.test(part) ? part : `${at}/${part}`;
      const to = targets.get(key(at));
      if (to !== undefined) at = to;
    }
    return at === '' ? '/' : at;
  };
  return {
    read: (path) => {
      const text = texts.get(key(real(path)));
      return Promise.resolve(text === undefined ? { problem: 'missing' } : text.length > 256 * 1024 ? { problem: 'too_big' } : text.includes('\u0000') ? { problem: 'binary' } : { text, hash: `hash of ${text.slice(0, 20)}` });
    },
    real: (path) => Promise.resolve(real(path)),
  };
}
