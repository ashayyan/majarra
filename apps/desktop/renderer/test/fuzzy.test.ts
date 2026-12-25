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

  it('takes letters alone only where they begin words, so a word never finds rows it is not in', () => {
    expect(fuzzyScore('wrote', 'New routine')).toBeNull();
    expect(fuzzyScore('wrote', 'Model team')).toBeNull();
    expect(fuzzyScore('archived', 'Write a report, check it and save')).toBeNull();
    expect(fuzzyScore('setings', 'Open settings')).not.toBeNull();
    expect(fuzzyScore('nb', 'New bot')).not.toBeNull();
  });

  it('ranks the words as typed over the same words elsewhere in the row, and those over letters', () => {
    const typed = fuzzyScore('launch plan', 'The launch plan') ?? -Infinity;
    const words = fuzzyScore('plan launch', 'The launch plan') ?? -Infinity;
    const letters = fuzzyScore('lnpl', 'The launch plan') ?? -Infinity;
    expect(typed).toBeGreaterThan(words);
    expect(words).toBeGreaterThan(letters);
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

  it('ranks a whole word, in the name or the other words, and drops rows that only have the letters', () => {
    const list = [
      { id: 'loose', label: 'Limp its', alt: [] },
      { id: 'alt-word', label: 'Open usage', alt: ['plans limits cost'] },
      { id: 'word', label: 'Set limits', alt: [] },
    ];
    expect(filterCommands(list, 'limits').map((c) => c.id)).toEqual(['word', 'alt-word']);
    expect(filterCommands(list.slice(0, 1), 'limits').map((c) => c.id)).toEqual(['loose']);
    // The words were found somewhere else, in the chats.
    expect(filterCommands(list.slice(0, 1), 'limits', true)).toEqual([]);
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

  it('leaves out a row that waits to be asked for, until its words are typed', () => {
    const list = [{ id: 'part', label: 'Archived chats', alt: [], whenAsked: true }, ...commands];
    expect(filterCommands(list, '').map((c) => c.id)).toEqual(['new', 'stop', 'thread']);
    expect(filterCommands(list, 'archived').map((c) => c.id)).toEqual(['part']);
  });

  it('returns nothing when nothing matches', () => {
    expect(filterCommands(commands, 'zzz')).toEqual([]);
  });
});
