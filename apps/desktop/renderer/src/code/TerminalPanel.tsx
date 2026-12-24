import { useEffect, useId, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal, type ITheme } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { LineIcon } from '../icons/LineIcon';
import { useT, type MessageKey } from '../i18n';
import { killTerminal, openTerminal, readTerminal, resizeTerminal, writeTerminal, type TerminalProblem } from './terminal-api';

/**
 * P7-B6: the person's own terminal in a coding chat, in that chat's git copy. Opened only by their
 * press; closing the panel ends the shell.
 */

/** What the panel draws on: xterm in the app, a fake in tests (jsdom has no layout). */
export interface TerminalScreen {
  readonly cols: number;
  readonly rows: number;
  write(data: string): void;
  onInput(listener: (data: string) => void): void;
  /** Fits the screen to its box; calls back with the new size when it changed. */
  fit(): void;
  onResize(listener: (cols: number, rows: number) => void): void;
  dispose(): void;
}

export type TerminalScreenFactory = (host: HTMLElement) => TerminalScreen;

/** The terminal draws on a canvas, so it is told the app's own colours and code font. */
function look(host: HTMLElement): { fontFamily: string; theme: ITheme } {
  const css = getComputedStyle(host);
  const of = (token: string) => css.getPropertyValue(token).trim();
  return {
    fontFamily: of('--mono') || 'monospace',
    theme: {
      background: of('--raise'),
      foreground: of('--ink'),
      cursor: of('--ink'),
      cursorAccent: of('--raise'),
      selectionBackground: of('--control'),
      black: of('--side'),
      red: of('--bad'),
      green: of('--add'),
      yellow: of('--c-6'),
      blue: of('--c-1'),
      magenta: of('--c-5'),
      cyan: of('--c-3'),
      white: of('--ink-2'),
      brightBlack: of('--mute'),
      brightRed: of('--bad'),
      brightGreen: of('--add'),
      brightYellow: of('--c-6'),
      brightBlue: of('--c-1'),
      brightMagenta: of('--c-5'),
      brightCyan: of('--c-3'),
      brightWhite: of('--ink-press'),
    },
  };
}

export const xtermScreen: TerminalScreenFactory = (host) => {
  const own = look(host);
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'still';
  // minimumContrastRatio lifts a colour a program chose that would not read on this surface.
  const term = new Terminal({ convertEol: false, cursorBlink: !still, fontSize: 13, lineHeight: 1.25, scrollback: 5_000, minimumContrastRatio: 4.5, ...own });
  const fitter = new FitAddon();
  term.loadAddon(fitter);
  term.open(host);
  // The window's CSP blocks the <style> tags xterm's DOM renderer colors text with; WebGL draws colors itself.
  try {
    const webgl = new WebglAddon();
    webgl.onContextLoss(() => webgl.dispose());
    term.loadAddon(webgl);
  } catch {
    // No WebGL: plain text still works, without colors.
  }
  try {
    fitter.fit();
  } catch {
    // No size yet; the next fit sizes it.
  }
  // The code font may still be on its way: measure the letters again when it is here.
  let gone = false;
  void document.fonts
    .load(`13px ${own.fontFamily}`)
    .then(() => {
      if (gone) return;
      term.options.fontFamily = `${own.fontFamily}, monospace`;
      fitter.fit();
    })
    .catch(() => undefined);
  return {
    get cols() {
      return term.cols;
    },
    get rows() {
      return term.rows;
    },
    write: (data) => term.write(data),
    onInput: (listener) => void term.onData(listener),
    fit: () => {
      try {
        fitter.fit();
      } catch {
        // Hidden or zero-sized for a moment.
      }
    },
    onResize: (listener) => void term.onResize(({ cols, rows }) => listener(cols, rows)),
    dispose: () => {
      gone = true;
      term.dispose();
    },
  };
};

const PROBLEM_KEYS: Record<TerminalProblem, MessageKey> = {
  no_worktree: 'terminalNoWorktree',
  unavailable: 'terminalUnavailable',
  limit: 'terminalLimit',
  failed: 'terminalFailed',
};

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, Math.floor(n) || min));

type Status = { kind: 'opening' } | { kind: 'open' } | { kind: 'ended'; exitCode: number | null } | { kind: 'problem'; problem: TerminalProblem };

export function TerminalButton({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const t = useT();
  return (
    <button type="button" className="btn" aria-expanded={open} onClick={onToggle}>
      {t('terminalOpen')}
    </button>
  );
}

interface TerminalPanelProps {
  bridge: MajarraBridge;
  threadId: string;
  onClose: () => void;
  screen?: TerminalScreenFactory;
}

export function TerminalPanel({ bridge, threadId, onClose, screen = xtermScreen }: TerminalPanelProps) {
  const t = useT();
  const id = useId();
  const hostRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<Status>({ kind: 'opening' });
  const [round, setRound] = useState(0);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let alive = true;
    let terminalId: string | null = null;
    const view = screen(host);
    setStatus({ kind: 'opening' });
    const pump = async (tid: string) => {
      let cursor = 0;
      while (alive) {
        const r = await readTerminal(bridge, tid, cursor);
        if (!alive) return;
        if (r === null || r.gone) {
          setStatus({ kind: 'ended', exitCode: null });
          return;
        }
        if (r.data) view.write(r.data);
        cursor = r.cursor;
        if (r.ended) {
          setStatus({ kind: 'ended', exitCode: r.exitCode });
          return;
        }
      }
    };
    void (async () => {
      const opened = await openTerminal(bridge, threadId, clamp(view.cols, 10, 500), clamp(view.rows, 2, 200));
      if ('problem' in opened) {
        if (alive) setStatus({ kind: 'problem', problem: opened.problem });
        return;
      }
      const tid = opened.terminalId;
      terminalId = tid;
      if (!alive) {
        void killTerminal(bridge, tid);
        return;
      }
      setStatus({ kind: 'open' });
      view.onInput((data) => void writeTerminal(bridge, tid, data));
      view.onResize((cols, rows) => void resizeTerminal(bridge, tid, clamp(cols, 10, 500), clamp(rows, 2, 200)));
      view.fit();
      void pump(tid);
    })();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => view.fit()) : null;
    observer?.observe(host);
    return () => {
      alive = false;
      observer?.disconnect();
      if (terminalId !== null) void killTerminal(bridge, terminalId);
      view.dispose();
    };
  }, [bridge, threadId, screen, round]);

  return (
    <section className="terminal" aria-labelledby={`${id}-h`}>
      <div className="code-head">
        <h3 id={`${id}-h`} className="code-title">
          {t('terminalHeading')}
        </h3>
        <button type="button" className="btn btn-small btn-quiet code-close" onClick={onClose}>
          {t('terminalClose')}
        </button>
      </div>
      <p className="code-intro">{t('terminalNote')}</p>
      <div className="terminal-state">
        <p className="terminal-status" role="status" data-tone={status.kind === 'problem' ? 'problem' : undefined}>
          {status.kind === 'opening' && t('terminalStarting')}
          {status.kind === 'problem' && t(PROBLEM_KEYS[status.problem])}
          {status.kind === 'ended' && (status.exitCode === null ? t('terminalEnded') : fillTemplate(t('terminalEndedCode'), { code: String(status.exitCode) }))}
        </p>
        {status.kind === 'ended' && (
          <button type="button" className="btn btn-small" onClick={() => setRound((n) => n + 1)}>
            <LineIcon name="refresh" size={14} />
            {t('terminalRestart')}
          </button>
        )}
      </div>
      <div ref={hostRef} className="terminal-screen" hidden={status.kind === 'problem'} data-testid="terminal-screen" />
    </section>
  );
}
