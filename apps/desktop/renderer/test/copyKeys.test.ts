import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import en from '../src/i18n/en.json';
import { read } from './styleSheet';

it('keeps no words in en.json that nothing reads', () => {
  const files = readdirSync(join(process.cwd(), 'src'), { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f));
  const quoted = new Set(files.flatMap((f) => [...read(join('src', f)).matchAll(/['"`]([A-Za-z]\w*)['"`]/g)].map((m) => m[1])));
  // A count is asked for by its stem: countWords('routineInMinutes', n) reads routineInMinutesOne and …Other.
  // What a tool did is asked for by its tense and its act (chat/toolWords.ts), and each act stands there in quotes.
  const isAct = (key: string) => quoted.has(/^tool(?:Doing|Did|Do|Thing)([A-Z]\w*)$/.exec(key)?.[1] ?? '');
  const isRead = (key: string) => quoted.has(key) || isAct(key) || (/(One|Other)$/.test(key) && quoted.has(key.replace(/(One|Other)$/, '')));
  expect(Object.keys(en).filter((key) => !isRead(key))).toEqual([]);
});

it('has every key in en.json once, because the last of two silently wins', () => {
  const keys = [...read('src/i18n/en.json').matchAll(/^ {2}"([^"]+)":/gm)].map((m) => m[1]);
  expect(new Set(keys)).toEqual(new Set(Object.keys(en)));
  expect(keys.filter((key, i) => keys.indexOf(key) !== i)).toEqual([]);
});
