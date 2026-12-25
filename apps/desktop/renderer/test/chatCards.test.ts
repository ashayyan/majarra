/**
 * P8-F2: reading a run's checklist (todo card), its questions (clarify card) and the `/model`
 * slash command. Pure: what the engine sent, read as data.
 */
import { describe, expect, it } from 'vitest';
import { isTodoTool, readTodos, todoProgress } from '../src/chat/todos';
import { clarifyAnswer, readClarify, togglePick } from '../src/chat/clarify';
import { AS_SET, typedChoice } from '../src/chat/modelChoice';
import { readSlash, typingModel } from '../src/chat/slash';

describe('readTodos', () => {
  it("reads Claude Code's TodoWrite list", () => {
    const list = readTodos('TodoWrite', {
      todos: [
        { content: 'Read the notes', status: 'completed', activeForm: 'Reading' },
        { content: 'Write it', status: 'in_progress', activeForm: 'Writing' },
        { content: 'Send it', status: 'pending' },
      ],
    });
    expect(list).toEqual({
      items: [
        { text: 'Read the notes', status: 'done', level: 0 },
        { text: 'Write it', status: 'in_progress', level: 0 },
        { text: 'Send it', status: 'pending', level: 0 },
      ],
    });
    expect(list && todoProgress(list)).toEqual({ done: 1, total: 3 });
  });

  it("reads Codex's plan updates, with the note on why", () => {
    expect(readTodos('update_plan', { explanation: 'Two steps', plan: [{ step: 'A', status: 'inProgress' }, { step: 'B', status: 'pending' }] })).toEqual({
      items: [
        { text: 'A', status: 'in_progress', level: 0 },
        { text: 'B', status: 'pending', level: 0 },
      ],
      note: 'Two steps',
    });
  });

  it('drops what it cannot read and refuses other tools and shapes', () => {
    expect(isTodoTool('TodoWrite')).toBe(true);
    expect(isTodoTool('Bash')).toBe(false);
    expect(readTodos('Bash', { todos: [{ content: 'x', status: 'pending' }] })).toBeNull();
    expect(readTodos('TodoWrite', { todos: 'nope' })).toBeNull();
    expect(readTodos('TodoWrite', { todos: [{ content: '', status: 'pending' }, { content: 'x', status: 'weird' }] })).toBeNull();
    expect(readTodos('TodoWrite', '{"todos": []}')).toBeNull();
  });

  it('caps the list and each item, and keeps text as data', () => {
    const many = Array.from({ length: 80 }, (_, i) => ({ content: `<b>${String(i)}</b>`, status: 'pending' }));
    const list = readTodos('TodoWrite', { todos: [{ content: 'x'.repeat(500), status: 'pending' }, ...many] });
    expect(list?.items).toHaveLength(50);
    expect(list?.items[0]?.text.length).toBe(300);
    expect(list?.items[1]?.text).toBe('<b>0</b>');
  });
});

describe('readClarify', () => {
  const input = {
    questions: [
      {
        question: 'Which colour?',
        header: 'Colour',
        multiSelect: false,
        options: [{ label: 'Blue', description: 'Calm' }, { label: 'Gold' }, { label: 'Gold' }, { nope: 1 }],
      },
      { question: '   ', options: [] },
      { question: 'Anything else?', multiSelect: true, options: [] },
    ],
  };

  it('reads questions and their choices, dropping empty ones and repeats', () => {
    expect(readClarify('AskUserQuestion', input)).toEqual([
      {
        question: 'Which colour?',
        header: 'Colour',
        multiSelect: false,
        options: [{ label: 'Blue', description: 'Calm' }, { label: 'Gold' }],
      },
      { question: 'Anything else?', multiSelect: true, options: [] },
    ]);
  });

  it('refuses other tools and shapes', () => {
    expect(readClarify('Bash', input)).toBeNull();
    expect(readClarify('AskUserQuestion', { questions: [] })).toBeNull();
    expect(readClarify('AskUserQuestion', null)).toBeNull();
  });

  it('a press picks one choice, or toggles with multiSelect', () => {
    expect(togglePick([], 'Blue', false)).toEqual(['Blue']);
    expect(togglePick(['Blue'], 'Gold', false)).toEqual(['Gold']);
    expect(togglePick(['Blue'], 'Blue', false)).toEqual([]);
    expect(togglePick(['Blue'], 'Gold', true)).toEqual(['Blue', 'Gold']);
  });

  it('the answer reads as the person would write it', () => {
    const qs = readClarify('AskUserQuestion', input) ?? [];
    const join = (labels: readonly string[]) => labels.join(', ');
    const one = qs.slice(0, 1);
    expect(clarifyAnswer(one, [['Gold']], '', join)).toBe('Gold');
    expect(clarifyAnswer(one, [[]], '  my own  ', join)).toBe('my own');
    expect(clarifyAnswer(one, [[]], '', join)).toBe('');
    expect(clarifyAnswer(qs, [['Blue'], []], 'and quickly', join)).toBe('Which colour?: Blue\nand quickly');
    expect(clarifyAnswer(one, [['Gold', 'Blue']], '', join)).toBe('Blue, Gold');
  });
});

describe('/model', () => {
  const typed = (words: string) => typedChoice(words, AS_SET, false);
  const claude = (model: string) => ({ engine: null, model, effort: null });

  it('reads only a whole /model draft as the command', () => {
    expect(readSlash('/model')).toEqual({ command: 'model', arg: '' });
    expect(readSlash('  /MODEL  sonnet ')).toEqual({ command: 'model', arg: 'sonnet' });
    // Composer audit: more commands now; a /word that is none is named, not sent.
    expect(readSlash('/models')).toEqual({ command: null, typed: 'models' });
    expect(readSlash('please /model sonnet')).toBeNull();
    expect(readSlash('/mode')).toEqual({ command: 'mode', arg: '' });
  });

  it('shows the picker once /model is typed whole (the command list shows before)', () => {
    expect(typingModel('/mo')).toBe(false);
    expect(typingModel('/model')).toBe(true);
    expect(typingModel('/')).toBe(false);
    expect(typingModel('/x')).toBe(false);
    expect(typingModel('model')).toBe(false);
  });

  it('matches a model by id or by its name, or a start that fits one', () => {
    expect(typed('sonnet')).toEqual(claude('sonnet'));
    expect(typed('Opus')).toEqual(claude('opus'));
    expect(typed('hai')).toEqual(claude('haiku'));
    expect(typed('default')).toEqual(claude(''));
    expect(typed('gpt-9')).toBeNull();
    // An engine by its name, and a model id of the engine the chat is on.
    expect(typed('codex')).toEqual({ engine: 'codex', model: '', effort: null });
    expect(typedChoice('gpt-9', { engine: 'codex', model: '', effort: null }, false)).toEqual({ engine: 'codex', model: 'gpt-9', effort: null });
    expect(typed('')).toBeNull();
  });
});
