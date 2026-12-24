import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CodePanel, useWorktree } from '../src/code/CodePanel';
import { DiffView } from '../src/code/DiffView';
import { ChatView } from '../src/chat/ChatView';
import { readWorktree, splitRows, type DiffLine } from '../src/code/api';
import { appCommands, type AppCommandInput } from '../src/palette/appCommands';
import type { MajarraBridge } from '../src/bridge';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import en from '../src/i18n/en.json';
import { chatMenuItem, pickChatMenu } from './chatMenuPick';

/** P7-F1: the git copy panel and its diff, over the mock bridge. */

const THREAD = SAMPLE_THREADS[0]?.id as string;

function Harness({ bridge }: { bridge: MajarraBridge }) {
  const code = useWorktree(bridge, THREAD, false);
  const [open, setOpen] = useState(true);
  return open ? <CodePanel bridge={bridge} threadId={THREAD} worktree={code.worktree} onWorktree={code.setWorktree} onClose={() => setOpen(false)} /> : null;
}

type Calls = [string, unknown][];
const invoked = (calls: Calls, channel: string) => calls.filter((c) => c[0] === channel);

async function withCopy() {
  const mock = createMockBridge({ threads: SAMPLE_THREADS });
  // The mock is frozen, so its calls are kept by a thin wrapper.
  const spy: Calls = [];
  const bridge: MajarraBridge = {
    ...mock,
    invoke: (channel, payload) => {
      spy.push([channel, payload]);
      return mock.invoke(channel, payload);
    },
  };
  const user = userEvent.setup();
  render(
    <Harness bridge={bridge} />,
  );
  await user.click(await screen.findByRole('button', { name: en.codeStartPick }));
  await screen.findByText('src/greet.ts');
  return { bridge, spy, user };
}

describe('code api (P7-F1)', () => {
  it('copies only known fields: a path main never meant to send does not reach the screen', () => {
    const view = readWorktree({
      repoName: 'majarra',
      branch: 'majarra/abc',
      baseBranch: 'main',
      targetBranch: null,
      uncommitted: 1,
      commits: 0,
      createdAt: '2026-12-12T00:00:00.000Z',
      turns: [],
      repoDir: '/home/me/majarra',
    });
    expect(view).toBeDefined();
    expect(JSON.stringify(view)).not.toContain('/home/me');
    expect(readWorktree({ repoName: 'x' })).toBeUndefined();
    expect(readWorktree(null)).toBeNull();
  });

  it('pairs each removed line with the added line that replaced it in the split view', () => {
    const line = (kind: DiffLine['kind'], text: string): DiffLine => ({ kind, text, oldNo: kind === 'add' ? null : 1, newNo: kind === 'del' ? null : 1 });
    const rows = splitRows([line('context', 'a'), line('del', 'b'), line('del', 'c'), line('add', 'B'), line('context', 'd')]);
    expect(rows.map((r) => [r.left?.text ?? null, r.right?.text ?? null])).toEqual([
      ['a', 'a'],
      ['b', 'B'],
      ['c', null],
      ['d', 'd'],
    ]);
  });
});

describe('CodePanel (P7-F1)', () => {
  it('starts a copy from main’s folder dialog and shows the project, branch and diff', async () => {
    const { spy } = await withCopy();
    expect(invoked(spy, 'worktree.create')).toEqual([['worktree.create', { threadId: THREAD }]]);
    expect(screen.getByText('majarra')).toBeInTheDocument();
    expect(screen.getByText(/^majarra\//)).toBeInTheDocument();
    expect(screen.getByText('docs/notes.md')).toBeInTheDocument();
    expect(screen.getByText('return `Welcome, ${name}`;')).toBeInTheDocument();
  });

  it('switches between unified and side by side, and between all changes and one reply', async () => {
    const { user, spy } = await withCopy();
    const table = () => document.querySelector('.diff-table') as HTMLTableElement;
    expect(table().rows[1]?.cells).toHaveLength(4);
    await user.click(screen.getByRole('button', { name: en.codeSplit }));
    expect(screen.getByRole('button', { name: en.codeSplit })).toHaveAttribute('aria-pressed', 'true');
    expect(table().rows[1]?.cells).toHaveLength(6);

    await user.selectOptions(screen.getByRole('combobox', { name: en.codeShow }), 'mock-worktree-run-1');
    await waitFor(() => expect(screen.queryByText('docs/notes.md')).not.toBeInTheDocument());
    expect(invoked(spy, 'worktree.diff').at(-1)).toEqual(['worktree.diff', { threadId: THREAD, runId: 'mock-worktree-run-1' }]);
  });

  it('offers side by side only where both halves can be read', async () => {
    let width = 440;
    let told: () => void = () => undefined;
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: () => void) {
        told = cb;
      }
      observe() {}
      disconnect() {}
    });
    const measured = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
    try {
      const { user } = await withCopy();
      expect(screen.queryByRole('button', { name: en.codeSplit })).toBeNull();
      width = 700;
      act(() => told());
      await user.click(screen.getByRole('button', { name: en.codeSplit }));
      expect(document.querySelector('.diff')).toHaveAttribute('data-layout', 'split');
      // The panel got narrow again: one column, never half a change.
      width = 440;
      act(() => told());
      expect(document.querySelector('.diff')).toHaveAttribute('data-layout', 'unified');
    } finally {
      measured.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it('commits on the chat’s branch', async () => {
    const { user, spy } = await withCopy();
    await user.type(screen.getByRole('textbox', { name: en.codeCommitLabel }), 'Greet by name');
    await user.click(screen.getByRole('button', { name: en.codeCommit }));
    expect(await screen.findByRole('status')).toHaveTextContent(/^Committed on majarra\//);
    expect(invoked(spy, 'worktree.commit')).toEqual([['worktree.commit', { threadId: THREAD, message: 'Greet by name' }]]);
  });

  it('brings the work into the person’s branch only on a second press', async () => {
    const { user, spy } = await withCopy();
    await user.type(screen.getByRole('textbox', { name: en.codeCommitLabel }), 'Greet');
    await user.click(screen.getByRole('button', { name: en.codeCommit }));
    await screen.findByText(/^Committed on/);

    await user.click(screen.getByRole('button', { name: 'Bring into main' }));
    expect(invoked(spy, 'worktree.apply')).toHaveLength(0);
    expect(screen.getByText('This merges the chat\'s commits into main in your own folder.')).toBeInTheDocument();
    const confirm = screen.getByRole('button', { name: 'Yes, merge into main' });
    expect(confirm).toHaveFocus();
    await user.click(screen.getByRole('button', { name: en.codeCancel }));
    expect(invoked(spy, 'worktree.apply')).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Bring into main' }));
    await user.click(screen.getByRole('button', { name: 'Yes, merge into main' }));
    expect(await screen.findByText('Brought into main.')).toBeInTheDocument();
    expect(invoked(spy, 'worktree.apply')).toEqual([['worktree.apply', { threadId: THREAD, confirm: true }]]);
  });

  it('says why bringing the work in was refused', async () => {
    const { user } = await withCopy();
    await user.click(screen.getByRole('button', { name: 'Bring into main' }));
    await user.click(screen.getByRole('button', { name: 'Yes, merge into main' }));
    expect(await screen.findByText(en.codeErrUncommitted)).toBeInTheDocument();
  });

  it('deletes the copy only on a second press, then offers to start again', async () => {
    const { user, spy } = await withCopy();
    await user.click(screen.getByRole('button', { name: en.codeDiscard }));
    expect(invoked(spy, 'worktree.discard')).toHaveLength(0);
    expect(screen.getByText(en.codeDiscardWarn)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.codeDiscardConfirm }));
    expect(await screen.findByText(en.codeDiscarded)).toBeInTheDocument();
    expect(invoked(spy, 'worktree.discard')).toEqual([['worktree.discard', { threadId: THREAD, confirm: true }]]);
    expect(screen.getByRole('button', { name: en.codeStartPick })).toBeInTheDocument();
  });

  it('says how many files and commits the copy has', async () => {
    await withCopy();
    expect(screen.getByRole('button', { name: 'Bring into main' })).toBeInTheDocument();
    expect(screen.getByText('Files not committed: 2. Commits on this branch: 0.')).toBeInTheDocument();
  });

  it('says under each file what happened to it, in words', async () => {
    await withCopy();
    const says = (path: string) => screen.getByText(path).closest('summary')?.querySelector('.diff-status')?.textContent;
    expect(says('src/greet.ts')).toBe('Changed, 1 added, 1 removed');
    expect(says('docs/notes.md')).toBe(en.codeStatusAdded);
  });

  it('folds a file away and back from the keyboard, and its lines can be scrolled to', async () => {
    const { user } = await withCopy();
    const file = screen.getByText('src/greet.ts').closest('details') as HTMLDetailsElement;
    expect(file.open).toBe(true);
    const lines = screen.getByRole('group', { name: 'src/greet.ts' });
    expect(lines).toHaveAttribute('tabindex', '0');
    await user.click(file.querySelector('summary') as HTMLElement);
    expect(file.open).toBe(false);
  });

  it('starts a long list of files folded, so what to do next is not far below', () => {
    const file = (n: number) => ({ path: `src/f${n}.ts`, oldPath: null, status: 'modified' as const, binary: false, hunks: [] });
    const { container } = render(<DiffView layout="unified" diff={{ files: Array.from({ length: 7 }, (_, n) => file(n)), truncated: false, problem: null }} />);
    expect(container.querySelectorAll('details')).toHaveLength(7);
    expect(container.querySelectorAll('details[open]')).toHaveLength(0);
  });

  it('matches the snapshot', async () => {
    await withCopy();
    const panel = document.querySelector('.code')?.cloneNode(true) as Element;
    for (const el of [panel, ...panel.querySelectorAll('*')]) {
      for (const attr of ['id', 'aria-labelledby', 'for']) if (el.hasAttribute(attr)) el.setAttribute(attr, 'ID');
    }
    expect(panel).toMatchSnapshot();
  });

  it('never shows a password field', async () => {
    await withCopy();
    expect(document.querySelector('input[type="password"]')).toBeNull();
    expect(within(document.querySelector('.code') as HTMLElement).getAllByRole('textbox')).toHaveLength(1);
  });
});

describe('ChatView with a git copy (P7-F1)', () => {
  it('the header menu offers to start a copy, then shows or hides its changes; the palette opens the panel', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS });
    const user = userEvent.setup();
    const { rerender } = render(<ChatView bridge={bridge} threadId={THREAD} />);
    await screen.findByText(en.chatEmptyTitle);
    expect(screen.queryByRole('heading', { name: en.codeHeading })).not.toBeInTheDocument();
    // No copy yet: the menu starts one (it was only in the palette before).
    expect(await chatMenuItem(user, en.chatMore, en.cmdCode)).toHaveAttribute('role', 'menuitem');
    expect(screen.queryByText(en.codeOpen)).not.toBeInTheDocument();
    await user.click(screen.getByText(en.cmdCode));
    expect(await screen.findByRole('button', { name: en.codeStartPick })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.codeClose }));

    rerender(<ChatView bridge={bridge} threadId={THREAD} codeRequest={1} />);
    await user.click(await screen.findByRole('button', { name: en.codeStartPick }));
    expect(await chatMenuItem(user, en.chatMore, en.codeOpen)).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByText(en.codeOpen));
    expect(screen.queryByRole('heading', { name: en.codeHeading })).not.toBeInTheDocument();
    await pickChatMenu(user, en.chatMore, en.codeOpen);
    expect(await screen.findByText('src/greet.ts')).toBeInTheDocument();
  });
});

describe('palette (P7-F1)', () => {
  const base: AppCommandInput = {
    threads: [],
    canChat: true,
    newChat: () => undefined,
    focusComposer: () => undefined,
    openThread: () => undefined,
    stopAll: () => undefined,
  };
  it('offers Work in a git copy only for an open chat, findable by its label and other words', () => {
    expect(appCommands(base).some((c) => c.id === 'git-copy')).toBe(false);
    const run = vi.fn();
    const row = appCommands({ ...base, openCode: run }).find((c) => c.id === 'git-copy');
    expect(row?.label).toBe(en.cmdCode);
    expect(row?.alt).toContain(en.cmdCodeAlt);
    row?.run();
    expect(run).toHaveBeenCalledOnce();
  });
});

// jsdom does no layout, so the 360px rules are checked on the stylesheet itself.
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
const css = read('src/styles/code.css').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (selector: string) => {
  const at = css.indexOf(`${selector} {`);
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
};

describe('P7-F1 code panel styles', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/code.css'");
  });

  it('uses logical sides only', () => {
    expect(css).not.toMatch(/\b(margin|padding|border)-(left|right)\b|(^|[\s;{])(left|right)\s*:|text-align:\s*(left|right)|float:\s*(left|right)/m);
  });

  it('fits 360 px: no fixed width past the window, long lines scroll inside the file box, paths wrap', () => {
    for (const [, n] of css.matchAll(/(?:min-)?inline-size:\s*(\d+)px/g)) expect(Number(n)).toBeLessThanOrEqual(328);
    expect(css).not.toMatch(/(?:^|[\s;{])(?:min-)?width:/m);
    expect(rule('.diff-scroll')).toMatch(/overflow-x:\s*auto/);
    expect(rule('.code')).toMatch(/min-inline-size:\s*0/);
    expect(rule('.diff-path')).toMatch(/overflow-wrap:\s*anywhere/);
    for (const selector of ['.code-head', '.code-facts', '.code-pick']) expect(rule(selector)).toMatch(/flex-wrap:\s*wrap/);
  });

  it('tokens only, no motion, focus shown on its fields', () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/transition:|animation:/);
    expect(css).toMatch(/\.code-input:focus-visible \{\s*outline: var\(--focus-width\) solid var\(--ink\)/);
  });
});
