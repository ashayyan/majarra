import { describe, expect, it } from 'vitest';
import { foldText } from '../src/palette/foldText';
import { filterCommands, fuzzyScore } from '../src/palette/fuzzy';

describe('foldText', () => {
  it('lowercases Latin and drops spaces at the ends', () => {
    expect(foldText('  New Chat ')).toBe('new chat');
  });

  it('folds compatibility forms and runs of spaces', () => {
    expect(foldText('Ｎｅｗ   Chat')).toBe('new chat');
  });

  // Names the person typed stay findable, in whatever language they are.
  it('folds accents, and the Arabic marks, letter forms and digits people leave out', () => {
    expect(foldText('Café')).toBe('cafe');
    expect(foldText('مُحَادَثَة')).toBe(foldText('محادثه'));
    expect(foldText('جــديدة')).toBe(foldText('جديدة'));
    expect(foldText('أإآٱا')).toBe('ااااا');
    expect(foldText('على')).toBe('علي');
    expect(foldText('٢٠٢٦')).toBe('2026');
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

  it('finds a chat named in Arabic with or without hamza and marks', () => {
    expect(fuzzyScore('اوقف', 'أوقف العمل')).not.toBeNull();
    expect(fuzzyScore('محادثه جديده', 'مُحادثة جديدة')).not.toBeNull();
  });

  it('an empty query matches everything with the same score', () => {
    expect(fuzzyScore('', 'anything')).toBe(0);
  });
});

describe('filterCommands', () => {
  const commands = [
    { id: 'new', label: 'New chat', alt: ['Start a conversation'] },
    { id: 'stop', label: 'Stop all bots', alt: ['Halt'] },
    { id: 'thread', label: 'Fix CI on Windows runner', alt: [] },
  ];

  it('keeps the given order for an empty query', () => {
    expect(filterCommands(commands, '').map((c) => c.id)).toEqual(['new', 'stop', 'thread']);
  });

  it('finds a command by its other words too', () => {
    expect(filterCommands(commands, 'halt').map((c) => c.id)).toEqual(['stop']);
    expect(filterCommands(commands, 'conversation').map((c) => c.id)).toEqual(['new']);
  });

  it('finds a thread title, case-insensitive', () => {
    expect(filterCommands(commands, 'windows').map((c) => c.id)).toEqual(['thread']);
  });

  it('ranks a match on the shown label over one only on the other words', () => {
    const list = [
      { id: 'alt-only', label: 'Start', alt: ['chat'] },
      { id: 'label', label: 'chat now', alt: [] },
    ];
    expect(filterCommands(list, 'chat').map((c) => c.id)).toEqual(['label', 'alt-only']);
  });

  it('ranks a whole word, in the name or the other words, over letters scattered through a name', () => {
    const list = [
      { id: 'loose', label: 'Log in my first tests', alt: [] },
      { id: 'alt-word', label: 'Open usage', alt: ['plans limits cost'] },
      { id: 'word', label: 'Set limits', alt: [] },
    ];
    expect(filterCommands(list, 'limits').map((c) => c.id)).toEqual(['word', 'alt-word', 'loose']);
    const spaced = [
      { id: 'other-words', label: 'Start', alt: ['new room'] },
      { id: 'name', label: 'A new room', alt: [] },
      { id: 'longer', label: 'A new roomy place', alt: [] },
    ];
    expect(filterCommands(spaced, 'new room').map((c) => c.id)).toEqual(['name', 'longer', 'other-words']);
  });

  it('goes by the command, not the bot, when the bot’s name only has the letters', () => {
    const list = [
      { id: 'other', label: 'Review documents', alt: ['edit document'] },
      { id: 'edit', label: 'Edit Evening digest', alt: [], bot: { name: 'Evening digest' } },
    ];
    expect(filterCommands(list, 'edit').map((c) => c.id)).toEqual(['edit', 'other']);
  });

  it('returns nothing when nothing matches', () => {
    expect(filterCommands(commands, 'zzz')).toEqual([]);
  });
});
