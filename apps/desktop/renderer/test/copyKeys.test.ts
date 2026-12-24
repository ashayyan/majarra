import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import en from '../src/i18n/en.json';
import { read } from './styleSheet';

it('keeps no words in en.json that nothing reads', () => {
  const files = readdirSync(join(process.cwd(), 'src'), { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f));
  const quoted = new Set(files.flatMap((f) => [...read(join('src', f)).matchAll(/['"`]([A-Za-z]\w*)['"`]/g)].map((m) => m[1])));
  // A count is asked for by its stem: countWords('routineInMinutes', n) reads routineInMinutesOne and …Other.
  const isRead = (key: string) => quoted.has(key) || (/(One|Other)$/.test(key) && quoted.has(key.replace(/(One|Other)$/, '')));
  expect(Object.keys(en).filter((key) => !isRead(key))).toEqual([]);
});
