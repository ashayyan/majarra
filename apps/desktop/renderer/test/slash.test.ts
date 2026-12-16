import { describe, expect, it } from 'vitest';
import { filterSlash, findSlash, matchMode, readSlash, slashQuery, typingModel, unescapeSlash } from '../src/chat/slash';

describe('slash commands: reading the box (composer audit)', () => {
  it('reads a command and its words, by name or by an Arabic or English alias', () => {
    expect(readSlash('/model sonnet')).toEqual({ command: 'model', arg: 'sonnet' });
    expect(readSlash('  /NEW  ')).toEqual({ command: 'new', arg: '' });
    expect(readSlash('/clear')).toEqual({ command: 'new', arg: '' });
    expect(readSlash('/مهارات')).toEqual({ command: 'skills', arg: '' });
    expect(readSlash('/نموذج opus')).toEqual({ command: 'model', arg: 'opus' });
    expect(readSlash('/?')).toEqual({ command: 'help', arg: '' });
  });

  it('a /word that is no command is named; a path, //words and plain text are messages', () => {
    expect(readSlash('/foo bar')).toEqual({ command: null, typed: 'foo' });
    expect(readSlash('/home/me/notes.txt what is this?')).toBeNull();
    expect(readSlash('//model')).toBeNull();
    expect(readSlash('hello /model')).toBeNull();
    expect(readSlash('/')).toBeNull();
    expect(unescapeSlash('//model is a word')).toBe('/model is a word');
    expect(unescapeSlash('/home/me')).toBe('/home/me');
  });

  it('the list opens only while the first word is typed', () => {
    expect(slashQuery('/')).toBe('');
    expect(slashQuery('/mo')).toBe('mo');
    expect(slashQuery('/model ')).toBeNull();
    expect(slashQuery('/a/b')).toBeNull();
    expect(slashQuery('hi')).toBeNull();
    expect(typingModel('/model')).toBe(true);
    expect(typingModel('/mo')).toBe(false);
    expect(typingModel('/model opus')).toBe(false);
  });

  it('filters by name first, then by what a command does, in either language', () => {
    expect(filterSlash('').map((c) => c.name)).toEqual(['model', 'mode', 'new', 'attach', 'skills', 'help']);
    expect(filterSlash('mo').map((c) => c.name)).toEqual(['model', 'mode']);
    expect(filterSlash('مها').map((c) => c.name)).toEqual(['skills']);
    expect(filterSlash('shortcut').map((c) => c.name)).toEqual(['help']);
    expect(filterSlash('محادثة جديدة').map((c) => c.name)).toEqual(['new']);
    expect(filterSlash('zzz')).toEqual([]);
    expect(findSlash('إرفاق')?.name).toBe('attach');
  });

  it('reads a mode by id, a short word or its name in either language', () => {
    expect(matchMode('always')).toBe('ask_always');
    expect(matchMode('risky')).toBe('ask_risky');
    expect(matchMode('full')).toBe('full_access');
    expect(matchMode('nope')).toBeNull();
  });
});
