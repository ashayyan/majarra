import { describe, expect, it } from 'vitest';
import { filterCommands, fuzzyScore, normalize } from '../src/palette/fuzzy';

describe('normalize: Arabic and Latin folding', () => {
  it('lowercases Latin and drops spaces at the ends', () => {
    expect(normalize('  New Chat ')).toBe('new chat');
  });

  it('drops tashkeel and tatweel', () => {
    expect(normalize('مُحَادَثَة')).toBe(normalize('محادثه'));
    expect(normalize('جــديدة')).toBe(normalize('جديدة'));
  });

  it('folds alef forms, alef maqsura and taa marbuta', () => {
    expect(normalize('أإآٱا')).toBe('ااااا');
    expect(normalize('على')).toBe('علي');
    expect(normalize('محادثة')).toBe('محادثه');
  });

  it('folds Arabic-Indic digits to Latin', () => {
    expect(normalize('٢٠٢٦')).toBe('2026');
  });
});

describe('fuzzyScore', () => {
  it('matches letters in order, not necessarily next to each other', () => {
    expect(fuzzyScore('nch', 'New chat')).not.toBeNull();
    expect(fuzzyScore('hcn', 'New chat')).toBeNull();
  });

  it('ranks a prefix over a run inside a word over a scattered match', () => {
    const prefix = fuzzyScore('new', 'New chat') ?? -Infinity;
    const inner = fuzzyScore('hat', 'New chat') ?? -Infinity;
    const scattered = fuzzyScore('nwc', 'New chat') ?? -Infinity;
    expect(prefix).toBeGreaterThan(inner);
    expect(inner).toBeGreaterThan(scattered);
  });

  it('ignores spaces in the query', () => {
    expect(fuzzyScore('new ch', 'New chat')).not.toBeNull();
  });

  it('matches Arabic with or without hamza and diacritics', () => {
    expect(fuzzyScore('اوقف', 'أوقف كل البوتات')).not.toBeNull();
    expect(fuzzyScore('محادثة', 'محادثة جديدة')).not.toBeNull();
    expect(fuzzyScore('محادثه جديده', 'مُحادثة جديدة')).not.toBeNull();
  });

  it('an empty query matches everything with the same score', () => {
    expect(fuzzyScore('', 'anything')).toBe(0);
  });
});

describe('filterCommands', () => {
  const commands = [
    { id: 'new', label: 'محادثة جديدة', alt: ['New chat'] },
    { id: 'stop', label: 'أوقف كل البوتات', alt: ['Stop all bots'] },
    { id: 'lang', label: 'بدّل اللغة إلى English', alt: ['Switch language to English'] },
    { id: 'thread', label: 'Fix CI on Windows runner', alt: [] },
  ];

  it('keeps the given order for an empty query', () => {
    expect(filterCommands(commands, '').map((c) => c.id)).toEqual(['new', 'stop', 'lang', 'thread']);
  });

  it('finds Arabic labels from an Arabic query', () => {
    expect(filterCommands(commands, 'اوقف').map((c) => c.id)).toEqual(['stop']);
    expect(filterCommands(commands, 'جديده').map((c) => c.id)).toEqual(['new']);
  });

  it('finds Arabic-UI commands from their English name too', () => {
    expect(filterCommands(commands, 'stop').map((c) => c.id)).toEqual(['stop']);
    expect(filterCommands(commands, 'english').map((c) => c.id)).toEqual(['lang']);
  });

  it('finds an English thread title from an English query, case-insensitive', () => {
    expect(filterCommands(commands, 'windows').map((c) => c.id)).toEqual(['thread']);
  });

  it('ranks a match on the shown label over one only on the other language', () => {
    const list = [
      { id: 'alt-only', label: 'ابدأ', alt: ['chat'] },
      { id: 'label', label: 'chat now', alt: [] },
    ];
    expect(filterCommands(list, 'chat').map((c) => c.id)).toEqual(['label', 'alt-only']);
  });

  it('returns nothing when nothing matches', () => {
    expect(filterCommands(commands, 'zzz')).toEqual([]);
  });
});
