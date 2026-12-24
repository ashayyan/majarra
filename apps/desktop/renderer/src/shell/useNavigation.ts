import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { JobView, ThreadSummary } from '../bridge';
import { focusComposer, focusQuestion } from '../keymap/useKeymap';
import { changeView } from './viewChange';

/** The screens that cover the chat. The chat stays under them, so a reply keeps streaming. */
export type ScreenView =
  | 'usage'
  | 'logbook'
  | 'connections'
  | 'routines'
  | 'settings'
  | 'pipeline'
  | 'team'
  | 'boards'
  | 'library'
  | 'meetings'
  | 'trophies';
export type MainView = 'chat' | ScreenView;

export interface OpenChat {
  /** Bumped when the person opens another thread or a new chat, so the view starts fresh. */
  view: number;
  threadId: string | null;
  title?: string;
  /** Opened from the keyboard or the palette: put the cursor in its composer once it shows. */
  focusComposer?: boolean;
  /** P2-F2: a new chat with this bot; its first prompt creates the thread with the bot's id. */
  bot?: { id: string; name: string };
  /** P2-F2: a room's thread, or a new chat in the room (its first prompt creates the thread with the roomId). */
  roomId?: string;
  /** P5-F2: text the new composer starts with (the welcome's starter suggestion). */
  draft?: string;
  /** A message in the chat to bring on screen, found by a search. */
  messageId?: string;
  /** P2-F1: opened as the galaxy (palette): focus goes to the sky, not the composer. */
  focusGalaxy?: boolean;
}

/** What a chat is opened with; its view number is given here. */
type ChatTarget = Omit<OpenChat, 'view'>;

/**
 * Where the person is: which chat is open and what covers it, and the ways to get anywhere else.
 * Every way goes through here, so each one changes the view the same way.
 */
export function useNavigation() {
  const [chat, setChat] = useState<OpenChat>({ view: 0, threadId: null });
  const [view, setView] = useState<MainView>('chat');
  // Back from a screen: the cursor goes to the message box once the chat shows again.
  const [closed, setClosed] = useState(0);
  // A question of the open chat was asked for: the cursor goes to it once the chat shows.
  const [answering, setAnswering] = useState(0);
  // UX-10: the brief is Home's first card; asked for, it opens unfolded.
  const [briefReveal, setBriefReveal] = useState(false);

  useEffect(() => {
    if (closed > 0) focusComposer();
  }, [closed]);
  useEffect(() => {
    if (answering > 0) focusQuestion();
  }, [answering]);
  // A thread opened or a chat started from the keyboard puts the cursor in the new composer,
  // once the chat view for it is on screen.
  useEffect(() => {
    if (chat.focusComposer) focusComposer();
  }, [chat.view, chat.focusComposer]);
  useEffect(() => {
    if (chat.focusGalaxy) document.querySelector<HTMLElement>('.galaxy-list [tabindex="0"]')?.focus();
  }, [chat.view, chat.focusGalaxy]);

  const here = useRef({ threadId: chat.threadId, view });
  useLayoutEffect(() => {
    here.current = { threadId: chat.threadId, view };
  });
  const open = useCallback((target: ChatTarget) => {
    // The chat that is open already: only what covers it goes, so a message being written stays.
    if (target.threadId !== null && target.threadId === here.current.threadId) {
      const write = target.focusComposer === true;
      if (target.messageId !== undefined) setChat((c) => ({ ...c, messageId: target.messageId as string }));
      if (here.current.view === 'chat') {
        if (write) focusComposer();
        return;
      }
      changeView(() => {
        setView('chat');
        if (write) setClosed((n) => n + 1);
      });
      return;
    }
    changeView(() => {
      setView('chat');
      setChat((c) => ({ ...target, view: c.view + 1 }));
    });
  }, []);
  const show = useCallback((next: MainView) => changeView(() => setView(next)), []);
  const back = useCallback(
    () =>
      changeView(() => {
        setView('chat');
        setClosed((n) => n + 1);
      }),
    [],
  );
  const showBrief = useCallback(
    () =>
      changeView(() => {
        setView('chat');
        // Already on Home: keep the chat view as it is, so a message being typed there stays.
        setChat((c) => (c.threadId || c.bot || c.roomId ? { view: c.view + 1, threadId: null } : c));
        setBriefReveal(true);
      }),
    [],
  );

  /** A thread from the list: `write` puts the cursor in its composer. */
  const openThread = useCallback(
    (thread: ThreadSummary, write = true) =>
      open({
        threadId: thread.id,
        title: thread.title,
        ...(write && { focusComposer: true }),
        ...(thread.roomId && { roomId: thread.roomId }),
      }),
    [open],
  );

  const actions = useMemo(
    () => ({
      open,
      show,
      back,
      showBrief,
      openThread,
      newChat: () => open({ threadId: null, focusComposer: true }),
      /** P2-F1: Home, with the focus in its sky. */
      openGalaxy: () => open({ threadId: null, focusGalaxy: true }),
      /**
       * A draft in a new chat, from the ask bar, an offer, the morning brief or the welcome. Nothing
       * is sent until the person sends it.
       */
      startDraft: (text: string) => open({ threadId: null, focusComposer: true, draft: text }),
      /** The first prompt of a new chat made its thread. Same view, no remount: the reply keeps streaming into it. */
      threadCreated: (threadId: string) => setChat((c) => ({ ...c, threadId })),
      /** A bot was renamed: a new chat with it, not sent yet, shows the new name. */
      botRenamed: (bot: { id: string; name: string }) =>
        setChat((c) => (c.bot?.id === bot.id ? { ...c, bot: { id: bot.id, name: bot.name } } : c)),
      /** A bot or room was deleted: a new chat with it, not sent yet, can no longer be created. Start a plain one. */
      botGone: (id: string) => setChat((c) => (c.bot?.id === id && !c.threadId ? { view: c.view + 1, threadId: null } : c)),
      roomGone: (id: string) => setChat((c) => (c.roomId === id && !c.threadId ? { view: c.view + 1, threadId: null } : c)),
      /** To what the open chat asks. From a screen over it the cursor waits until the chat shows. */
      toQuestion: () => {
        const answer = () => setAnswering((n) => n + 1);
        if (here.current.view === 'chat') return answer();
        changeView(() => {
          setView('chat');
          answer();
        });
      },
      briefShown: () => setBriefReveal(false),
    }),
    [open, show, back, showBrief, openThread],
  );

  return { chat, view, briefReveal, ...actions };
}

export type Navigation = ReturnType<typeof useNavigation>;

/** P11-B2: Open on a job's notice shows the thread the job works on. */
export function openJobThread(nav: Navigation, threads: readonly ThreadSummary[], job: JobView, refreshList: () => void): void {
  const thread = threads.find((t) => t.id === job.threadId);
  if (thread) return nav.openThread(thread);
  nav.open({ threadId: job.threadId, focusComposer: true });
  if (job.threadId !== nav.chat.threadId) refreshList();
}
