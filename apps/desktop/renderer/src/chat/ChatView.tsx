import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { CHAT_MODES, onThreadUpdated, QUEUE_MAX_PER_THREAD, readRoom, type ChatMode, type MajarraBridge } from '../bridge';
import { APP_LANG, useT, type MessageKey } from '../i18n';
import { RUN_ERROR_COPY } from './runErrorCopy';
import { Message } from '../messages/Message';
import { OfferedApprovalCard } from '../approval/OfferedApprovalCard';
import { riskClassFor } from '../approval/riskClass';
import {
  createThread,
  decideApproval,
  getThread,
  getToolDetail,
  listPendingApprovals,
  readRunEvent,
  reportPaint,
  sendPrompt,
  forkThread,
  setThreadMode,
  setThreadModel,
  type ApprovalDecision,
} from './api';
import { listWaiting, queueMessage, removeWaiting, sendNextWaiting, steerMessage, type WaitingMessage } from './queue';
import {
  chatReducer,
  initialChat,
  QUEUED_ID,
  runPhase,
  SENT_ID,
  type ApprovalEntry,
  type CapFigures,
  type ChatMessage,
  type ReplyMeta,
  type RunEvent,
  type RunPhase,
  type ToolEntry,
} from './chatState';
import { afterNextPaint, createFrameBatch } from './frameBatch';
import { activityView } from './activity';
import { BrowserPanel } from '../browser/BrowserPanel';
import { LiveSpeed } from './LiveSpeed';
import type { RunPanelSnapshot } from '../runpanel/RunPanel';
import { PREWARM_TYPING_DEBOUNCE_MS, prewarmerFor } from './prewarm';
import { fillTemplate, formatUsd } from '../galaxy/model';
import { useHue } from '../planets/useHue';
import type { PlanetColor } from '../planets/looks';
import { WorkMark } from '../states/WorkMark';
import { Skeleton } from '../states/Skeleton';
import { SuhailNote } from '../states/SuhailNote';
import { AccountSwitchNotice } from '../accounts/AccountSwitchNotice';
import { ChatEmpty } from './ChatEmpty';
import { BotTitle } from '../bots/BotTitle';
import { ReplyChips } from './ReplyChips';
import { ToolRow, type ToolStatus } from './ToolRow';
import { createToolDetails, type ToolDetails } from './toolDetails';
import { useVirtualLog } from './useVirtualLog';
import { LineIcon } from '../icons/LineIcon';
import { CHAT_MODELS, ChatPicks, initialPicks, MODE_KEYS, MODEL_KEYS, picksPayload, type ChatModel, type ChatPicksValue } from './ChatPicks';
import { LoadedClarify, LoadedTodo, type ClarifyState } from './ChatCards';
import { isTodoTool, readTodos } from './todos';
import { isClarifyTool } from './clarify';
import {
  hasSkillRef,
  matchMode,
  matchModel,
  readSlash,
  SLASH_COMMANDS,
  typingModel,
  unescapeSlash,
  withoutSkillRef,
  withSkillRef,
  type SlashCommand,
} from './slash';
import { useSlashMenu } from './SlashMenu';
import { SkillsPopup } from '../skills/SkillsPopup';
import { listSkills } from '../skills/api';
import { ModelSlash } from './ModelSlash';
import { routeRoomMessage } from '../rooms/mentions';
import { RoomOwner } from '../rooms/RoomOwner';
import { RoomSky, SpeakerTag, type Speaker } from '../rooms/RoomSky';
import { useMentions } from '../rooms/useMentions';
import { useJob } from '../jobs/useJob';
import { JobPanel } from '../jobs/JobPanel';
import { GoalToggle } from './GoalToggle';
import { HelperLimits } from './HelperLimits';
import { isJobActive } from '../jobs/api';
import { CodePanel, useWorktree } from '../code/CodePanel';
import type { ChatMenuItem } from './ChatMenu';
import { ChatHead, chatStanding } from './ChatHead';
import { WorkPanelSlot } from '../shell/WorkPanel';
import type { LiveRun } from '../shell/liveRuns';
import { useThisWorkPanel, type WorkTab } from '../shell/workPanel';
import { PlusMenu, type PlusSection } from './PlusMenu';
import { getChatTools, setChatTools, toggled, type ChatToolView } from './chatTools';
import { FileViewer, keptFile } from '../fileview/FileViewer';
import type { FileViewRequest } from '../fileview/api';
import { MessageToolsContext, type MessageTools } from '../messages/messageTools';
import { GodModeScreen } from '../godmode/GodModeScreen';
// Speed pass: the terminal loads apart from the start (screens.ts).
import { TerminalPanel } from '../screens';
import { AttachedFiles } from './AttachedFiles';
import { useEngineUsage } from '../usage/RunCostLine';
import { useChatPlan } from '../usage/useChatPlan';
import { MicButton } from '../voice/MicButton';
import { withTranscript } from '../voice/api';
import {
  ATTACH_FILES_MAX,
  addAttached,
  attachDropped,
  attachUrl,
  dropEntries,
  pickAttachments,
  type AttachedFileView,
  type AttachPicked,
} from './attachments';

/**
 * How long a room waits for the next member's run to start before it stops showing that member as
 * answering (main skips a member that reached its cap meanwhile, and says nothing). A run that
 * starts later is still picked up.
 */
export const HANDOFF_LAPSE_MS = 20_000;

/**
 * P7-B1: main sends the next waiting message as soon as the run before it ends done. If its run has
 * not started after this long, the view asks main whether the message is still waiting (a cap
 * refused it): then it goes back to the queue for the person.
 */
export const QUEUE_CHECK_MS = 1_500;

/** A room thread (P2-F2): its live members, in room order, and the lead. */
export interface RoomChat {
  id: string;
  name: string;
  members: readonly Speaker[];
  leadId: string | null;
}

const LIST = new Intl.ListFormat(APP_LANG, { type: 'conjunction', style: 'long' });

/** Messages per history page (P1.5-F2): the newest page opens the thread, older ones come on scroll. */
export const HISTORY_PAGE = 100;

/** One row of the log: a message, an approval card, or the reply streaming in. */
type LogRow =
  | { key: string; kind: 'message'; message: ChatMessage }
  /** P8-F2: a line the app writes in the chat, e.g. after /model. Shown here only, never sent. */
  | { key: string; kind: 'note'; text: string }
  | { key: string; kind: 'approval'; approval: ApprovalEntry }
  | { key: 'streaming'; kind: 'streaming' };

const NOTICE_COPY = {
  writing: 'chatWriting',
  done: 'chatReplyDone',
  cancelled: 'chatCancelled',
  budget: 'chatBudgetStopped',
  cap: 'chatCapStopped',
} as const;

const PHASE_COPY: Record<Exclude<RunPhase['kind'], 'tool'>, MessageKey> = {
  thinking: 'runThinking',
  writing: 'chatWriting',
  waiting: 'runWaiting',
};

/** A tool's status in words: its approval card, when it has one, says more than the run does. */
function toolStatus(tool: ToolEntry, approvals: readonly ApprovalEntry[]): ToolStatus {
  if (tool.denied) return 'denied';
  const gate = approvals.find((a) => a.toolCallId === tool.toolCallId);
  if (gate?.status === 'denied') return 'denied';
  if (tool.state === 'running' && (gate?.status === 'pending' || gate?.status === 'sending')) return 'waiting';
  return tool.state;
}

interface ReplyExtrasProps {
  tools: readonly ToolEntry[] | undefined;
  meta: ReplyMeta | undefined;
  approvals: readonly ApprovalEntry[];
  label: string;
  details: ToolDetails | undefined;
  /** P8-F2: where this reply's clarify cards stand, and how an answer goes out. */
  clarify: ClarifyState;
  onAnswer: (text: string) => void;
}

/**
 * P8-F2: the todo call whose list the card shows: a live reply's latest readable list, or a stored
 * reply's latest call (its input is fetched to draw the card). Null: show the calls as rows.
 */
function latestTodo(tools: readonly ToolEntry[]): ToolEntry | null {
  for (let i = tools.length - 1; i >= 0; i--) {
    const tool = tools[i] as ToolEntry;
    if (!isTodoTool(tool.name)) continue;
    if (tool.storedId !== undefined || readTodos(tool.name, tool.input) !== null) return tool;
  }
  return null;
}

/**
 * Tool rows and chips under a reply; kept out of the message article so streaming markup holds.
 * P8-F2: TodoWrite-style calls become one checklist card that changes in place, and questions with
 * choices (AskUserQuestion) a clarify card; what cannot be read stays a plain tool row.
 */
function ReplyExtras({ tools, meta, approvals, label, details, clarify, onAnswer }: ReplyExtrasProps) {
  const all = tools ?? [];
  const todo = latestTodo(all);
  const todos = todo ? all.filter((t) => isTodoTool(t.name)) : [];
  const asks = all.filter((t) => isClarifyTool(t.name));
  const rest = all.filter((t) => !(todo && isTodoTool(t.name)) && !isClarifyTool(t.name));
  const row = (tool: ToolEntry) => (
    <li key={tool.toolCallId}>
      <ToolRow
        name={tool.name}
        input={tool.input}
        status={toolStatus(tool, approvals)}
        target={tool.target}
        storedId={tool.storedId}
        details={details}
        detailKey={tool.toolCallId}
      />
    </li>
  );
  const list = (items: readonly ToolEntry[]) => (
    <ul className="tool-list" aria-label={label}>
      {items.map(row)}
    </ul>
  );
  return (
    <>
      {todo && <LoadedTodo tool={todo} details={details} fallback={() => list(todos)} />}
      {rest.length > 0 && list(rest)}
      {asks.map((ask) => (
        <LoadedClarify key={ask.toolCallId} tool={ask} details={details} state={clarify} onAnswer={onAnswer} fallback={() => list([ask])} />
      ))}
      {meta && <ReplyChips meta={meta} />}
    </>
  );
}

const NO_ITEMS: readonly ChatMenuItem[] = [];

interface ChatViewProps {
  bridge: MajarraBridge | null;
  /** null starts a new thread; the first prompt creates it. */
  threadId: string | null;
  /** Shown until thread.get answers, so a picked thread has its name at once. */
  title?: string | undefined;
  onThreadCreated?: ((threadId: string) => void) | undefined;
  /** A run finished: the thread list can refresh its order. */
  onActivity?: (() => void) | undefined;
  onNewChat?: (() => void) | undefined;
  /**
   * The run panel's view of this thread (UX-4), derived from the same run events. Called when a
   * step changes, never for streamed text.
   */
  onRunSnapshot?: ((snapshot: RunPanelSnapshot) => void) | undefined;
  /** What the run did and is doing (RunPanel), shown under the plan once the chat has run. */
  activity?: ReactNode;
  /** P2-F2: a new chat with this bot. The first prompt creates the thread with its botId. */
  bot?: { id: string; name: string } | undefined;
  /** The planet of the bot this chat is with: the chat takes its hue. A room and a plain chat stay neutral. */
  avatar?: PlanetColor | null | undefined;
  /**
   * P2-F2: a room thread (or a new chat in a room: the first prompt creates the thread with its
   * roomId). Replies show who spoke, the run line whose turn it is, and the composer offers @names.
   */
  room?: RoomChat | undefined;
  /** Every bot the app knows, to name who wrote a reply (a member may have left the room since). */
  speakers?: readonly Speaker[] | undefined;
  /** P5-F2: what the composer starts with (the welcome's starter suggestion). Nothing is sent. */
  initialDraft?: string | undefined;
  /**
   * P2-F1: the home (the galaxy) shown in place of the empty thread while nothing is sent yet,
   * under `homeTitle`. The composer stays below it: the first prompt starts a plain chat.
   */
  home?: { title: string; body: ReactNode } | undefined;
  /**
   * P7-F1: the palette's "Work in a git copy" for this chat; each new value opens the code panel
   * (to pick a folder, or to show the copy it has). 0: never asked.
   */
  codeRequest?: number | undefined;
  /**
   * P7-F3: Ctrl+Shift+G. Each new value opens the changes, but only for a chat that already has
   * its git copy (unlike codeRequest, it never starts one). 0: never asked.
   */
  changesRequest?: number | undefined;
  /** P7-B4: opens Connected apps, offered when pushing to GitHub needs it connected. */
  onOpenConnections?: (() => void) | undefined;
  /** Skills pop-up asked for from outside the chat (the palette); onSkillsClosed when it closes. */
  skillsAsked?: boolean | undefined;
  onSkillsClosed?: (() => void) | undefined;
  /** Composer audit: /help opens the keyboard shortcuts sheet, which lists the commands too. Left out: no /help. */
  onOpenHelp?: (() => void) | undefined;
  /** Agents (2026-12-19): open another chat by id (a helper's, from the job's steps). */
  onOpenThread?: ((threadId: string) => void) | undefined;
  /** Main refused a bot's message at its daily cap: no run ever says so. */
  onBotLimit?: ((botId: string) => void) | undefined;
  /** What runs in this chat now, as the sidebar says it: it may have begun before the chat was opened. */
  liveRun?: LiveRun | null;
}

/**
 * P1-F1b: one thread with live streamed replies. The prompt goes out on thread.send and the
 * reply streams in on run.event. Only the start and end of a reply are announced (status
 * line), never each delta, so screen readers are not flooded.
 */
export function ChatView({
  bridge,
  threadId,
  title,
  onThreadCreated,
  onActivity,
  onNewChat,
  onRunSnapshot,
  activity,
  bot,
  room,
  avatar = null,
  speakers,
  initialDraft,
  home,
  codeRequest = 0,
  changesRequest = 0,
  onOpenConnections,
  skillsAsked = false,
  onSkillsClosed,
  onOpenHelp,
  onOpenThread,
  onBotLimit,
  liveRun = null,
}: ChatViewProps) {
  const t = useT();
  const headingId = useId();
  const [state, dispatch] = useReducer(chatReducer, threadId, initialChat);
  const [draft, setDraft] = useState(initialDraft ?? '');
  // A new chat's own mode and model (owner, 2026-12-11), sent once with thread.create.
  const [picks, setPicks] = useState(() => initialPicks(bot !== undefined));
  /** P8-F2 /model: an opened chat's own model ('' is the default), the lines it wrote, and a note under the box. */
  const [threadModel, setThreadModelNow] = useState<{ threadId: string; model: string; engine?: string | undefined } | null>(null);
  /** An opened chat's own mode (null: the bot's level), and whether its picks are open under the header. */
  const [threadMode, setThreadModeNow] = useState<{ threadId: string; mode: ChatMode | null } | null>(null);
  const [headPicksOpen, setHeadPicksOpen] = useState(false);
  /** Dec 17 tidy-up: a new chat's mode and model show when picked from the composer's "+" menu. */
  const [picksOpen, setPicksOpen] = useState(false);
  // The open thread when it is a bot's: App stops passing `bot` once a chat is saved.
  const [botThread, setBotThread] = useState<string | null>(null);
  /** The open chat's bot, for the skills pop-up (its own skills show beside the shared ones). */
  const [threadBot, setThreadBot] = useState<{ threadId: string; botId: string } | null>(null);
  const [notes, setNotes] = useState<readonly { id: string; threadId: string | null; after: string | null; text: string }[]>([]);
  const [slashNote, setSlashNote] = useState<string | null>(null);
  // P12-O3: files that go with the next message (ids and names only), and a line about the last pick.
  const [attached, setAttached] = useState<AttachedFileView[]>([]);
  const [attachNote, setAttachNote] = useState<string | null>(null);
  // Composer audit: the address box Attach > A link opens, and whether something is dragged over the box.
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkDraft, setLinkDraft] = useState('');
  const [linkBusy, setLinkBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const linkRef = useRef<HTMLInputElement>(null);
  // Composer (2026-12-19): the image picker the "+" menu opens, the file in the viewer, and the
  // connected apps this chat uses (a new chat keeps its choice here until it has an id).
  const imageRef = useRef<HTMLInputElement>(null);
  const [viewing, setViewing] = useState<FileViewRequest | null>(() => keptFile(threadId));
  const [chatTools, setChatToolsView] = useState<ChatToolView[]>([]);
  const [pendingOff, setPendingOff] = useState<string[]>([]);
  const [loadedTitle, setLoadedTitle] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  // P12-H3: the chat's owner, as main reports it; untagged messages go there. Null: the room's lead.
  const [owner, setOwner] = useState<{ threadId: string; botId: string | null } | null>(null);
  const ownerId = owner && owner.threadId === state.threadId ? owner.botId : null;
  const leadId = room ? (ownerId !== null && room.members.some((m) => m.id === ownerId) ? ownerId : room.leadId) : null;
  const threadNow = state.threadId;
  const onOwner = useCallback((botId: string | null) => setOwner({ threadId: threadNow ?? '', botId }), [threadNow]);
  const mentions = useMentions({
    members: room ? room.members : null,
    leadId,
    draft,
    setDraft,
    boxRef,
  });
  const speakerOf = (botId: string | null | undefined): Speaker | null =>
    botId ? (room?.members.find((m) => m.id === botId) ?? speakers?.find((m) => m.id === botId) ?? null) : null;
  const names = (ids: readonly string[]) =>
    LIST.format(ids.map((id) => speakerOf(id)?.name ?? t('roomSpeakerGone')));
  // The thread events belong to. Updated before paint so a run started from a new thread
  // is never filtered out by a stale id.
  const threadRef = useRef(state.threadId);
  /** P7-B1: events of chats not shown here, kept only while an edit from here is on its way. */
  const forkHeld = useRef<Map<string, RunEvent[]> | null>(null);
  /** P7-B1: a prompt sent from this view, by its local id, to its stored id (from thread.send). */
  const [storedIds, setStoredIds] = useState<ReadonlyMap<string, string>>(() => new Map());
  /** P7-B1: messages kept after an edit from here: their ids are the source chat's, not this one's. */
  const [sourceIds, setSourceIds] = useState<ReadonlySet<string>>(() => new Set());
  /** P7-B1: the prompt being edited: its id on screen and its stored id. */
  const [editing, setEditing] = useState<{ viewId: string; messageId: string } | null>(null);
  useLayoutEffect(() => {
    threadRef.current = state.threadId;
  }, [state.threadId]);
  /** P8-F2: the message a /model line goes after (the last one on screen when it was picked). */
  const lastMessageId = useRef<string | null>(null);
  useLayoutEffect(() => {
    lastMessageId.current = state.messages.at(-1)?.id ?? null;
  });

  const live = Boolean(bridge?.onRunEvent);

  // P11-F1: goal mode on a saved thread; the panel sits between the header and the log.
  const job = useJob(bridge, state.threadId);
  const [jobForm, setJobForm] = useState(false);
  // Agents (2026-12-19): the composer's Goal mode, and the header's helper limits.
  const [goalOn, setGoalOn] = useState(false);
  const [helpersOpen, setHelpersOpen] = useState(false);
  // Goal mode is offered on a saved chat with no goal in progress (a room's chat has no single bot).
  const goalShown = Boolean(bridge && state.threadId && !room && !(job.job && isJobActive(job.job)));
  // The panel beside the chat; null where a chat stands on its own, and then its parts show in place.
  const panel = useThisWorkPanel();
  // A plan opens the panel by itself, once per chat; so does each question it cannot go on without.
  const openPlan = useEffectEvent((key: string) => panel?.once(key, 'plan'));
  const plan = job.job;
  const planKey = plan && isJobActive(plan) ? `plan:${plan.threadId}` : null;
  const askKey = plan?.status === 'blocked' && plan.block ? `ask:${plan.id}:${plan.block.question.slice(0, 80)}` : null;
  useEffect(() => {
    if (planKey) openPlan(planKey);
    if (askKey) openPlan(askKey);
  }, [planKey, askKey]);

  // P1.5-F1: deltas wait outside React state and are committed at most once per animation
  // frame. Any other event (tool call, approval, end of run) commits the waiting deltas and
  // itself at once, so order holds and nothing but text is held back.
  useEffect(() => {
    if (!bridge?.onRunEvent) return;
    // The commit time stamps the end of a run for the reply time chip (UX-3).
    const batch = createFrameBatch<RunEvent>((events) => dispatch({ type: 'events', events, at: performance.now() }));
    const off = bridge.onRunEvent((payload) => {
      const read = readRunEvent(payload);
      if (!read) return;
      if (read.threadId !== threadRef.current) {
        // P7-B1: while an edit is on its way, the new chat's first events may come before its id.
        const held = forkHeld.current;
        if (held) held.set(read.threadId, [...(held.get(read.threadId) ?? []), read.event]);
        return;
      }
      batch.push(read.event);
      if (read.event.type !== 'text_delta') batch.flush();
    });
    return () => {
      off();
      batch.dispose();
    };
  }, [bridge]);

  // A generated title for this thread (thread.updated) replaces the header at once.
  useEffect(() => {
    if (!bridge) return;
    return onThreadUpdated(bridge, (update) => {
      if (update.threadId === threadRef.current) setLoadedTitle(update.title);
    });
  }, [bridge]);

  // Speed telemetry (P1.5-B5): once a run's first text is on screen, tell main after the paint.
  // Once per run; a run with no text is never reported.
  const reported = useRef(new Set<string>());
  const textRunId = state.textRunId;
  useEffect(() => {
    if (!bridge || !textRunId || reported.current.has(textRunId)) return;
    reported.current.add(textRunId);
    afterNextPaint(() => void reportPaint(bridge, textRunId));
  }, [bridge, textRunId]);

  // A thread this view created already holds everything said in it; loading it again would
  // race the reply that is streaming in.
  const createdHere = useRef<string | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);
  /** P3-F1: per-run cost for a new plain chat's model pick, read only while the picks show. */
  // P8-F2: `/model` in the box opens the picker under it (a plain chat only), with the same costs.
  const botChat = bot !== undefined || (state.threadId !== null && botThread === state.threadId);
  const slashOpen = !room && !botChat && typingModel(draft);
  const engineUsage = useEngineUsage(!room && !botChat && ((!state.threadId && !createdId) || slashOpen || headPicksOpen) ? bridge : null);
  const currentModel = state.threadId ? (threadModel?.threadId === state.threadId ? threadModel.model : '') : picks.model;
  // A plain chat that never picked a mode asks for risky steps; a bot's chat follows its bot.
  const currentMode = state.threadId ? ((threadMode?.threadId === state.threadId ? threadMode.mode : null) ?? (botChat ? null : 'ask_risky')) : picks.mode;
  const modeName = (mode: ChatMode | null) => t(mode === null ? 'chatModeBot' : MODE_KEYS[mode]);
  const modelPick: ChatModel = (CHAT_MODELS as readonly string[]).includes(currentModel) ? (currentModel as ChatModel) : '';
  const modelName = modelPick === currentModel ? t(MODEL_KEYS[modelPick]) : currentModel;

  useEffect(() => {
    if (!bridge || !threadId || threadId === createdHere.current) return;
    let current = true;
    // P1-F2c: the thread's pending approvals come with it, so a waiting card is back after a
    // thread switch or reload and its run can still be denied or approved from here.
    // P1.5-F2: only the newest page; older pages come in front as the person scrolls up.
    void Promise.all([
      getThread(bridge, threadId, { limit: HISTORY_PAGE }),
      listPendingApprovals(bridge, threadId),
    ]).then(([r, pending]) => {
      if (!current) return;
      if (r.ok) {
        setLoadedTitle(r.thread.title);
        setThreadModelNow({ threadId, model: r.thread.model ?? '', engine: r.thread.engine });
        setThreadModeNow({ threadId, mode: r.thread.mode ?? null });
        setBotThread(r.thread.botId === undefined ? null : threadId);
        setThreadBot(typeof r.thread.botId === 'string' ? { threadId, botId: r.thread.botId } : null);
        dispatch({
          type: 'loaded',
          messages: r.thread.messages,
          pending,
          hasMore: r.thread.hasMore,
          ...(r.thread.runError && { runError: r.thread.runError }),
        });
      } else {
        dispatch({ type: 'loadFailed' });
      }
    });
    return () => {
      current = false;
    };
  }, [bridge, threadId, attempt]);

  // A run this view did not start (a routine, the ask bar, the phone): main has the prompt it answers.
  const chatId = state.threadId;
  const adoptedRun = state.run?.adopted ? state.run.runId : null;
  useEffect(() => {
    if (!bridge || !chatId || !adoptedRun) return undefined;
    let current = true;
    void getThread(bridge, chatId, { limit: HISTORY_PAGE }).then((r) => {
      if (current && r.ok) dispatch({ type: 'adopted', runId: adoptedRun, messages: r.thread.messages });
    });
    return () => {
      current = false;
    };
  }, [bridge, chatId, adoptedRun]);

  // A run ended without its reply on screen: read the chat again, once nothing streams into it.
  const { missed } = state;
  const reread = useRef(0);
  const settled = state.run === null && state.load === 'ready';
  useEffect(() => {
    if (!bridge || !chatId || !settled || missed === reread.current) return undefined;
    let current = true;
    void Promise.all([getThread(bridge, chatId, { limit: HISTORY_PAGE }), listPendingApprovals(bridge, chatId)]).then(([r, pending]) => {
      if (!current) return;
      reread.current = missed;
      if (!r.ok) return;
      dispatch({ type: 'loaded', messages: r.thread.messages, pending, hasMore: r.thread.hasMore, ...(r.thread.runError && { runError: r.thread.runError }) });
    });
    return () => {
      current = false;
    };
  }, [bridge, chatId, settled, missed]);

  // P1.5-F2: the page before the oldest message here, once at a time; a failed page waits for Retry.
  const historyRef = useRef({ history: state.history, first: state.messages[0]?.id, threadId: state.threadId });
  useLayoutEffect(() => {
    historyRef.current = { history: state.history, first: state.messages[0]?.id, threadId: state.threadId };
  });
  const loadOlder = useCallback(
    (retry = false) => {
      const { history, first, threadId: id } = historyRef.current;
      if (!bridge || !id || !first || !history.hasMore || history.loading || (history.failed && !retry)) return;
      historyRef.current = { ...historyRef.current, history: { ...history, loading: true } };
      dispatch({ type: 'olderLoading' });
      void getThread(bridge, id, { limit: HISTORY_PAGE, before: first }).then((r) => {
        if (threadRef.current !== id) return;
        dispatch(r.ok ? { type: 'olderLoaded', messages: r.thread.messages, hasMore: r.thread.hasMore } : { type: 'olderFailed' });
      });
    },
    [bridge],
  );

  // Opened tool rows and their fetched inputs, for this view's life (P1.5-F2).
  const details = useMemo(() => (bridge ? createToolDetails((id) => getToolDetail(bridge, id)) : undefined), [bridge]);

  // The row holding focus stays mounted when it scrolls out of the window.
  const [focusKey, setFocusKey] = useState<string | null>(null);

  // UX-4: hand the run panel this thread's steps. activityView gives the same object back until a
  // step or an approval changes, so text deltas publish nothing.
  const panelView = activityView(state);
  const hasHistory = state.messages.length > 0;
  const panelThread = state.threadId;
  // P2-F2: the panel names whose turn it is; it gets the names with the view.
  const panelSpeakers = useMemo(
    () => (room ? [...room.members, ...(speakers ?? []).filter((b) => !room.members.some((m) => m.id === b.id))] : undefined),
    [room, speakers],
  );
  // Who pays for these runs: only a bot on the person's own API key shows money, here and in the job.
  const opened = threadModel !== null && threadModel.threadId === state.threadId ? threadModel : null;
  const chatBotId = bot?.id ?? (threadBot && threadBot.threadId === state.threadId ? threadBot.botId : null);
  const planPays = useChatPlan(bridge, {
    ready: state.threadId === null || opened !== null || createdId === state.threadId,
    engine: opened?.engine ?? null,
    botId: room ? (state.run?.botId ?? state.messages.findLast((m) => m.botId !== undefined)?.botId ?? null) : chatBotId,
    running: state.run !== null,
  });
  useLayoutEffect(() => {
    onRunSnapshot?.({
      threadId: panelThread,
      view: panelView,
      hasHistory,
      ...(panelSpeakers && { speakers: panelSpeakers }),
      ...(planPays !== undefined && { plan: planPays }),
    });
  }, [onRunSnapshot, panelThread, panelView, hasHistory, panelSpeakers, planPays]);

  const notify = useEffectEvent(() => onActivity?.());
  const finished =
    state.notice === 'done' ||
    state.notice === 'cancelled' ||
    state.notice === 'budget' ||
    state.notice === 'cap' ||
    state.runError !== null;
  useEffect(() => {
    if (finished) notify();
  }, [finished]);

  const running = state.run !== null;
  // P7-F1: the chat's own git copy, read again when a reply ends; its panel opens from the header
  // button (only once the chat has a copy) or from the palette.
  const code = useWorktree(bridge, room ? null : state.threadId, running);
  const [codeOpen, setCodeOpen] = useState(false);
  // P7-B6: the person's own terminal in the chat's git copy; closing it ends the shell.
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [godOpen, setGodOpen] = useState(false);
  // A deleted copy closes it, so a new copy never starts a shell without a press.
  if (terminalOpen && !code.worktree) setTerminalOpen(false);
  // Skills pop-up: the composer's Skills button or `/skills`, or the palette (skillsAsked).
  const [skillsOwn, setSkillsOwn] = useState(false);
  const skillsOpen = skillsOwn || skillsAsked;
  const closeSkills = () => {
    setSkillsOwn(false);
    onSkillsClosed?.();
  };
  const skillBotId = chatBotId;
  const chatHue = useHue(avatar);
  // The skills this chat can name with `/name` (its bot's and shared), so the slash menu does not
  // call them unknown. Read again each time the pop-up closes, since it can add or turn off skills.
  const [skillNames, setSkillNames] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    if (!bridge || skillsOpen) return;
    let live = true;
    void listSkills(bridge, skillBotId).then((answer) => {
      if (live && answer.ok) setSkillNames(new Set(answer.value.map((s) => s.name)));
    });
    return () => {
      live = false;
    };
  }, [bridge, skillBotId, skillsOpen]);
  const showCode = () => {
    setCodeOpen(true);
    panel?.show('changes');
  };
  const onCodeAsked = useEffectEvent(showCode);
  const codeAsked = useRef(codeRequest);
  useEffect(() => {
    if (codeRequest === codeAsked.current) return;
    codeAsked.current = codeRequest;
    onCodeAsked();
  }, [codeRequest]);
  const onChangesAsked = useEffectEvent(() => {
    if (code.worktree) showCode();
  });
  const changesAsked = useRef(changesRequest);
  useEffect(() => {
    if (changesRequest === changesAsked.current) return;
    changesAsked.current = changesRequest;
    onChangesAsked();
  }, [changesRequest]);
  const capNote = useCapRoomName(bridge, state.budget?.cap);

  // P7-B1: the thread's waiting messages, once it is open (rooms answer by their own order: no queue).
  const [queueNote, setQueueNote] = useState<string | null>(null);
  const queueThread = bridge && !room && state.load === 'ready' ? state.threadId : null;
  useEffect(() => {
    if (!bridge || !queueThread) return;
    let current = true;
    void listWaiting(bridge, queueThread).then((r) => {
      if (current && r.ok) dispatch({ type: 'waiting', waiting: r.data });
    });
    return () => {
      current = false;
    };
  }, [bridge, queueThread]);

  // P7-B1: main was to send the next waiting message; if its run has not started, ask main.
  const expected = state.run && state.run.runId === null && state.run.promptId?.startsWith(QUEUED_ID) ? state.run.promptId : null;
  useEffect(() => {
    if (!bridge || !queueThread || !expected) return;
    let current = true;
    const timer = setTimeout(() => {
      void listWaiting(bridge, queueThread).then((r) => {
        if (!current || !r.ok) return;
        if (r.data.some((w) => `${QUEUED_ID}${w.id}` === expected)) dispatch({ type: 'queueLapsed', waiting: r.data });
      });
    }, QUEUE_CHECK_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [bridge, queueThread, expected]);

  // P2-F2: the next room member has not started; if main skipped it, stop waiting after a while.
  const waitingHandoff = state.run !== null && state.run.runId === null && state.run.handoff !== null;
  useEffect(() => {
    if (!waitingHandoff) return;
    const timer = setTimeout(() => dispatch({ type: 'handoffLapsed' }), HANDOFF_LAPSE_MS);
    return () => clearTimeout(timer);
  }, [waitingHandoff, state.run?.botId]);

  // P1.5-B4: start the thread's engine before the person sends: once the opened thread has
  // loaded, and again shortly after they type. Never while a turn of this thread is running.
  const warmable = bridge && state.load === 'ready' && !running ? state.threadId : null;
  const warmableRef = useRef(warmable);
  useLayoutEffect(() => {
    warmableRef.current = warmable;
  }, [warmable]);
  const openedId = state.load === 'ready' && threadId === state.threadId ? threadId : null;
  const openedWarm = useRef(false);
  useEffect(() => {
    if (!bridge || !openedId || openedWarm.current || openedId !== warmableRef.current) return;
    openedWarm.current = true;
    prewarmerFor(bridge)(openedId);
  }, [bridge, openedId]);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (typingTimer.current) clearTimeout(typingTimer.current);
    },
    [],
  );
  const warmOnTyping = () => {
    if (!bridge || !warmableRef.current) return;
    if (typingTimer.current) clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => {
      typingTimer.current = null;
      const id = warmableRef.current;
      if (id) prewarmerFor(bridge)(id);
    }, PREWARM_TYPING_DEBOUNCE_MS);
  };

  const canSendNow = live && !running && state.load === 'ready';
  const canSend = canSendNow && draft.trim() !== '';
  // P7-B1: while the bot answers, a new message waits in the queue (files go with a sent message only).
  const queueing = running && !room && state.threadId !== null;
  const canQueue = live && queueing && state.load === 'ready' && draft.trim() !== '' && attached.length === 0;

  // Each card sits right after the reply of the run that asked; the reply id is its runId. A run
  // that left no reply (yet) puts it right after the prompt that started it (#35 MINOR), so it
  // never drops below later turns. One flat list of rows, so a card moving from the live reply
  // to the stored one keeps its state. Plain data: only the rows in the window become elements.
  const shown = new Set<string>();
  const rows: LogRow[] = [];
  const replied = new Set(state.messages.filter((m) => m.role === 'assistant').map((m) => m.id));
  const streamingRun = state.run && (state.run.text || state.run.tools.length > 0) ? state.run.runId : null;
  const approvalsByRun = new Map<string, ApprovalEntry[]>();
  for (const a of state.approvals) approvalsByRun.set(a.runId, [...(approvalsByRun.get(a.runId) ?? []), a]);
  const byPrompt = new Map<string, ApprovalEntry[]>();
  for (const a of state.approvals) {
    if (a.promptId) byPrompt.set(a.promptId, [...(byPrompt.get(a.promptId) ?? []), a]);
  }
  // P8-F2: this chat's /model lines, each after the message that was last when it was picked.
  const chatNotes = notes.filter((n) => n.threadId === state.threadId);
  const placed = new Set<string>();
  const notesAfter = (id: string | null) => {
    for (const n of chatNotes) {
      if (placed.has(n.id) || (id !== null && n.after !== id)) continue;
      placed.add(n.id);
      rows.push({ key: `note-${n.id}`, kind: 'note', text: n.text });
    }
  };
  for (const m of state.messages) {
    rows.push({ key: m.id, kind: 'message', message: m });
    const candidates = m.role === 'assistant' ? approvalsByRun.get(m.id) : byPrompt.get(m.id);
    for (const a of candidates ?? []) {
      const anchored = m.role === 'assistant' || (!replied.has(a.runId) && a.runId !== streamingRun);
      if (!anchored || shown.has(a.approvalId)) continue;
      shown.add(a.approvalId);
      rows.push({ key: `approval-${a.approvalId}`, kind: 'approval', approval: a });
    }
    notesAfter(m.id);
  }
  if (state.run && (state.run.text || state.run.tools.length > 0)) {
    rows.push({ key: 'streaming', kind: 'streaming' });
  }
  // P7-B1: notes handed to the live run, under its reply as it streams.
  for (const n of state.run?.notes ?? []) rows.push({ key: n.id, kind: 'message', message: n });
  notesAfter(null);
  for (const a of state.approvals) {
    if (!shown.has(a.approvalId)) rows.push({ key: `approval-${a.approvalId}`, kind: 'approval', approval: a });
  }
  // Cards still waiting on the person stay mounted, so one takes focus once and keeps its state.
  const keep = state.approvals
    .filter((a) => a.status === 'pending' || a.status === 'sending')
    .map((a) => `approval-${a.approvalId}`);
  if (focusKey) keep.push(focusKey);
  const {
    attach: attachLog,
    plan: logPlan,
    measure: measureRow,
    onScroll: onLogScroll,
    pinned: logPinned,
    toEnd: logToEnd,
  } = useVirtualLog({ keys: rows.map((r) => r.key), keep, onNearStart: loadOlder });

  /**
   * P7-B1: edit from here. The chat on screen keeps the words before the edited prompt and sends the
   * new words; main puts them in a new chat and the source chat stays as it was. A refusal brings
   * the source back on screen with the edit still in the box.
   */
  const forkFrom = useCallback(
    async (edit: { viewId: string; messageId: string }) => {
      const source = state.threadId;
      if (!bridge || !canSend || !source) return;
      const text = draft;
      const localId = `local-${crypto.randomUUID()}`;
      const before = { messages: state.messages, approvals: state.approvals, waiting: state.waiting, history: state.history };
      setDraft('');
      setEditing(null);
      dispatch({ type: 'forkStart', editedId: edit.viewId, localId, text, at: performance.now() });
      logToEnd();
      boxRef.current?.focus();
      forkHeld.current = new Map();
      const r = await forkThread(bridge, source, edit.messageId, text);
      const held = forkHeld.current;
      forkHeld.current = null;
      if (!r.ok) {
        dispatch({ type: 'forkFailed', ...before, code: r.code });
        setDraft((now) => (now === '' ? text : now));
        setEditing(edit);
        return;
      }
      setSourceIds((now) => new Set([...now, ...before.messages.map((m) => m.id)]));
      setStoredIds((now) => new Map(now).set(localId, r.messageId));
      threadRef.current = r.threadId;
      createdHere.current = r.threadId;
      setCreatedId(r.threadId);
      setLoadedTitle(r.title);
      // The fork keeps the source's bot, mode and model.
      setThreadModeNow({ threadId: r.threadId, mode: threadMode?.threadId === source ? threadMode.mode : null });
      setThreadModelNow({ threadId: r.threadId, model: threadModel?.threadId === source ? threadModel.model : '', engine: threadModel?.threadId === source ? threadModel.engine : undefined });
      if (botThread === source) setBotThread(r.threadId);
      if (threadBot?.threadId === source) setThreadBot({ ...threadBot, threadId: r.threadId });
      dispatch({ type: 'created', threadId: r.threadId });
      const early = held?.get(r.threadId);
      if (early && early.length > 0) dispatch({ type: 'events', events: early, at: performance.now() });
      onThreadCreated?.(r.threadId);
    },
    [bridge, canSend, draft, state.threadId, state.messages, state.approvals, state.waiting, state.history, logToEnd, onThreadCreated, threadMode, threadModel, botThread, threadBot],
  );

  /** P7-B1: the stored id a prompt on screen can be edited from, if it has one in this chat. */
  const editableId = (m: ChatMessage): string | undefined => {
    if (m.role !== 'user' || m.steering || room || sourceIds.has(m.id)) return undefined;
    // A queued message shown going out has no stored id here yet; reopening the chat gives it one.
    if (m.id.startsWith(QUEUED_ID) || m.id.startsWith(SENT_ID)) return undefined;
    return m.id.startsWith('local-') ? storedIds.get(m.id) : m.id;
  };
  const canEdit = live && !running && state.load === 'ready' && state.threadId !== null && editing === null;
  const startEdit = (m: ChatMessage, messageId: string) => {
    setEditing({ viewId: m.id, messageId });
    setDraft(m.text);
    setAttached([]);
    setAttachNote(null);
    boxRef.current?.focus();
  };
  const cancelEdit = () => {
    setEditing(null);
    setDraft('');
    boxRef.current?.focus();
  };

  const queueDraft = useCallback(async () => {
    if (!bridge || !canQueue || !state.threadId) return;
    const text = draft;
    setDraft('');
    setQueueNote(null);
    boxRef.current?.focus();
    const r = await queueMessage(bridge, state.threadId, text);
    if (!r.ok || r.data.full) {
      setDraft((now) => (now === '' ? text : now));
      setQueueNote(r.ok ? fillTemplate(t('chatQueueFull'), { count: String(QUEUE_MAX_PER_THREAD) }) : t('chatQueueFailed'));
      if (r.ok) dispatch({ type: 'waiting', waiting: r.data.waiting });
      return;
    }
    dispatch({ type: 'waiting', waiting: r.data.waiting });
    // Main had already finished the run and sent the message at once: show it going out.
    if (r.data.runId !== null) dispatch({ type: 'queuedSent', localId: `${SENT_ID}${r.data.runId}`, text, at: performance.now() });
  }, [bridge, canQueue, draft, state.threadId, t]);

  /**
   * P7-B1 steering: the box's words go to the live run as a note it reads at its next step,
   * without stopping. An engine that cannot take one mid-run gets it through the queue (and the
   * view says so); while an approval waits nothing is done and the words stay in the box.
   */
  const steerDraft = useCallback(async () => {
    if (!bridge || !canQueue || !state.threadId) return;
    const text = draft;
    setDraft('');
    setQueueNote(null);
    boxRef.current?.focus();
    const r = await steerMessage(bridge, state.threadId, text);
    const putBack = () => setDraft((now) => (now === '' ? text : now));
    if (!r.ok) {
      putBack();
      setQueueNote(t('chatQueueFailed'));
      return;
    }
    dispatch({ type: 'waiting', waiting: r.data.waiting });
    switch (r.data.outcome) {
      case 'steered':
        dispatch({ type: 'steered', id: r.data.note.id, text: r.data.note.text });
        logToEnd();
        return;
      case 'queued':
        setQueueNote(t(r.data.reason === 'engine' ? 'chatSteerEngine' : 'chatSteerEnding'));
        return;
      case 'sent':
        dispatch({ type: 'queuedSent', localId: `${SENT_ID}${r.data.runId}`, text, at: performance.now() });
        return;
      case 'approval_pending':
        putBack();
        setQueueNote(t('chatSteerApproval'));
        return;
      case 'full':
        putBack();
        setQueueNote(fillTemplate(t('chatQueueFull'), { count: String(QUEUE_MAX_PER_THREAD) }));
        return;
    }
  }, [bridge, canQueue, draft, state.threadId, t, logToEnd]);

  const removeQueued = async (item: WaitingMessage) => {
    if (!bridge || !state.threadId) return;
    setQueueNote(null);
    const r = await removeWaiting(bridge, state.threadId, item.id);
    // The button is gone with the message: the next thing to do is write.
    boxRef.current?.focus();
    if (r.ok) dispatch({ type: 'waiting', waiting: r.data });
    else setQueueNote(t('chatQueueFailed'));
  };

  const sendNextQueued = async () => {
    const first = state.waiting[0];
    if (!bridge || !state.threadId || running || !first) return;
    setQueueNote(null);
    const r = await sendNextWaiting(bridge, state.threadId);
    if (!r.ok) {
      setQueueNote(t('chatQueueFailed'));
      return;
    }
    dispatch({ type: 'waiting', waiting: r.data.waiting });
    if (r.data.runId !== null) {
      dispatch({ type: 'queuedSent', localId: `${SENT_ID}${r.data.runId}`, text: first.text, at: performance.now() });
      logToEnd();
    }
  };

  /**
   * P8-F2 /model: the chat's model for its next messages. A new chat changes its pick (sent with
   * thread.create); an opened plain chat asks main and writes a line in the chat. Nothing is sent
   * to the engine. A bot's chat and a room keep their own models, so they only get a note.
   */
  const pickModel = useCallback(
    async (model: ChatModel, typed: string) => {
      setDraft('');
      boxRef.current?.focus();
      const name = t(MODEL_KEYS[model]);
      const id = state.threadId;
      if (!bridge) return;
      if (!id) {
        setPicks((now) => ({ ...now, model }));
        setPicksOpen(true);
        setSlashNote(fillTemplate(t('slashModelPicked'), { model: name }));
        return;
      }
      setSlashNote(null);
      const r = await setThreadModel(bridge, id, model === '' ? null : model);
      if (threadRef.current !== id) return;
      if (!r.ok) {
        setSlashNote(t('slashModelFailed'));
        setDraft((now) => (now === '' ? typed : now));
        return;
      }
      setThreadModelNow((now) => ({ threadId: id, model: r.model ?? '', engine: now?.threadId === id ? now.engine : undefined }));
      setNotes((now) => [
        ...now,
        { id: crypto.randomUUID(), threadId: id, after: lastMessageId.current, text: fillTemplate(t('chatModelChanged'), { model: name }) },
      ]);
      logToEnd();
    },
    [bridge, state.threadId, t, logToEnd],
  );

  /**
   * Tidy-up: an opened chat's mode and model change from its header, the same picks a new chat
   * has. Each change asks main and writes a line in the chat; Full access still warns first.
   */
  const changeHeadPicks = async (next: ChatPicksValue) => {
    const id = state.threadId;
    if (!bridge || !id) return;
    setSlashNote(null);
    let line: string;
    if (next.mode !== currentMode) {
      const r = await setThreadMode(bridge, id, next.mode);
      if (threadRef.current !== id) return;
      if (!r.ok) return setSlashNote(t('chatModeFailed'));
      setThreadModeNow({ threadId: id, mode: r.mode });
      line = fillTemplate(t('chatModeChanged'), { mode: modeName(r.mode) });
    } else if (next.model !== modelPick) {
      const r = await setThreadModel(bridge, id, next.model === '' ? null : next.model);
      if (threadRef.current !== id) return;
      if (!r.ok) return setSlashNote(t('slashModelFailed'));
      setThreadModelNow((now) => ({ threadId: id, model: r.model ?? '', engine: now?.threadId === id ? now.engine : undefined }));
      line = fillTemplate(t('chatModelChanged'), { model: t(MODEL_KEYS[next.model]) });
    } else return;
    setNotes((now) => [...now, { id: crypto.randomUUID(), threadId: id, after: lastMessageId.current, text: line }]);
    logToEnd();
  };

  /** Composer audit: what came of a pick, a drop, a paste or an address: kept items join the box, refusals get one line. */
  const tookAttachments = (picked: AttachPicked) => {
    if (!picked.ok) {
      setAttachNote(t('chatAttachFailed'));
      return;
    }
    setAttached((kept) => addAttached(kept, picked.files));
    const lines: string[] = [];
    const named = (reasons: readonly string[]) =>
      LIST.format(picked.refused.filter((r) => reasons.includes(r.reason)).map((r) => `\u2068${r.name.slice(0, 80)}\u2069`));
    const groups = [
      [['too_large', 'not_text', 'unreadable'], 'chatAttachRefused'],
      [['not_public'], 'chatAttachNotPublic'],
      [['unreachable'], 'chatAttachUnreachable'],
      [['empty'], 'chatAttachEmpty'],
    ] as const;
    for (const [reasons, key] of groups) {
      const names = named(reasons);
      if (names !== '') lines.push(fillTemplate(t(key), { names }));
    }
    setAttachNote(lines.length > 0 ? lines.join(' ') : null);
  };

  /** Room left for one more item, else a note that the message is full. */
  const roomToAttach = (): boolean => {
    if (attached.length < ATTACH_FILES_MAX) return true;
    setAttachNote(fillTemplate(t('chatAttachFull'), { count: String(ATTACH_FILES_MAX) }));
    return false;
  };

  const attachFiles = async (from: 'composer' | 'folder' = 'composer') => {
    if (!bridge || !roomToAttach()) return;
    tookAttachments(await pickAttachments(bridge, from));
  };

  /** Composer audit: an https address or a GitHub repository, read by main as outside text. */
  const attachLink = async () => {
    const url = linkDraft.trim();
    if (!bridge || url === '' || linkBusy || !roomToAttach()) return;
    setLinkBusy(true);
    const picked = await attachUrl(bridge, url);
    setLinkBusy(false);
    tookAttachments(picked);
    if (picked.ok && picked.files.length > 0) {
      setLinkDraft('');
      setLinkOpen(false);
      boxRef.current?.focus();
    } else linkRef.current?.focus();
  };

  /** Composer audit: files, folders or an image the person dropped or pasted; only what they gave is read. */
  const attachData = async (data: Pick<DataTransfer, 'files'> & { items?: DataTransfer['items'] }) => {
    if (!bridge || editing !== null || !roomToAttach()) return;
    const entries = await dropEntries(data);
    if (entries.length === 0) {
      setAttachNote(t('chatAttachDropNothing'));
      return;
    }
    tookAttachments(await attachDropped(bridge, entries));
  };

  /** The slash commands this chat offers: one whose screen is not here is left out. */
  const slashCommands: readonly SlashCommand[] = SLASH_COMMANDS.filter(
    (c) =>
      (c.name !== 'new' || onNewChat !== undefined) &&
      (c.name !== 'attach' || bridge !== null) &&
      (c.name !== 'skills' || bridge !== null) &&
      (c.name !== 'help' || onOpenHelp !== undefined),
  );

  /** Composer audit: /mode. Full access only turns on from the mode picker, after its warning. */
  const runMode = (arg: string) => {
    const modes = LIST.format(CHAT_MODES.map((m) => modeName(m)));
    if (room) return setSlashNote(t('slashModeRoom'));
    if (arg === '') return setSlashNote(fillTemplate(t('slashModeChoose'), { modes }));
    const mode = matchMode(arg);
    if (mode === null) return setSlashNote(fillTemplate(t('slashModeUnknown'), { name: `\u2068${arg.slice(0, 60)}\u2069`, modes }));
    if (mode === 'full_access') return setSlashNote(t('slashModeFull'));
    setDraft('');
    if (!state.threadId) {
      setPicks((now) => ({ ...now, mode }));
      setPicksOpen(true);
      setSlashNote(fillTemplate(t('slashModePicked'), { mode: modeName(mode) }));
      return;
    }
    void changeHeadPicks({ mode, model: modelPick });
  };

  /** P8-F2, composer audit: a slash command in the box is handled here and never sent. True when it was one. */
  const runSlash = (text: string): boolean => {
    const slash = readSlash(text);
    if (!slash) return false;
    if (slash.command === null) {
      // "Use in this chat": `/name …` naming one of the person's skills is a message; main turns it into the skill.
      if (skillNames.has(slash.typed)) return false;
      setSlashNote(fillTemplate(t('slashUnknown'), { name: `\u2068/${slash.typed.slice(0, 40)}\u2069` }));
      return true;
    }
    if (!slashCommands.some((c) => c.name === slash.command)) {
      setSlashNote(fillTemplate(t('slashNotHere'), { name: `/${slash.command}` }));
      return true;
    }
    const done = () => {
      setDraft('');
      setSlashNote(null);
    };
    switch (slash.command) {
      case 'mode':
        runMode(slash.arg);
        return true;
      case 'new':
        done();
        onNewChat?.();
        return true;
      case 'attach':
        done();
        void attachFiles();
        return true;
      case 'skills':
        done();
        setSkillsOwn(true);
        return true;
      case 'help':
        done();
        onOpenHelp?.();
        return true;
      case 'model':
        break;
    }
    if (room || botChat) {
      setSlashNote(t(room ? 'slashModelRoom' : 'slashModelBot'));
      return true;
    }
    // `/model` alone: the picker is open under the box; Enter does nothing more.
    if (slash.arg === '') {
      setSlashNote(t('slashModelChoose'));
      return true;
    }
    const model = matchModel(slash.arg, (m) => [t(MODEL_KEYS[m])]);
    if (model === null) {
      setSlashNote(
        fillTemplate(t('slashModelUnknown'), {
          // The person's own words, isolated so they cannot reorder the sentence around them.
          name: `\u2068${slash.arg.slice(0, 60)}\u2069`,
          models: LIST.format(CHAT_MODELS.map((m) => t(MODEL_KEYS[m]))),
        }),
      );
      return true;
    }
    void pickModel(model, text);
    return true;
  };

  const slashMenu = useSlashMenu({
    draft,
    setDraft,
    commands: slashCommands,
    hidden: slashOpen,
    boxRef,
    onRun: (command) => {
      runSlash(`/${command.name}`);
    },
  });

  /**
   * Send the box's words, or `override` (P8-F2: a clarify card's answer, sent as the person's next
   * message; the box and its files stay as they are).
   */
  /** Agents (2026-12-19): with Goal mode on, Send starts a goal from the message instead. */
  const startGoal = async () => {
    const goal = draft.trim();
    if (goal === '' || job.busy) return;
    setSlashNote(null);
    if (await job.start(goal, undefined, true)) {
      setDraft((now) => (now.trim() === goal ? '' : now));
      setGoalOn(false);
    } else setSlashNote(t('agentsGoalFailed'));
  };

  const submit = async (override?: string) => {
    const own = override === undefined;
    if (own && runSlash(draft)) return;
    if (own && goalShown && goalOn && !editing) return void startGoal();
    if (own && editing) return forkFrom(editing);
    if (own && queueing) return void queueDraft();
    if (!bridge || (own ? !canSend : !canSendNow || override.trim() === '')) return;
    // `//words` goes as `/words`: the way to send a message that starts with a slash.
    const text = own ? unescapeSlash(draft) : override;
    const files = own ? attached : [];
    const localId = `local-${crypto.randomUUID()}`;
    setSlashNote(null);
    if (own) {
      setDraft('');
      setAttached([]);
      setAttachNote(null);
    }
    // P2-F2: in a room, who answers and in what order, by main's own rules (mentions, else the lead).
    const route = room
      ? routeRoomMessage(text, { members: room.members.map((m) => ({ botId: m.id, name: m.name })), leadBotId: leadId })
      : undefined;
    dispatch({ type: 'submit', localId, text, at: performance.now(), ...(route && { route }) });
    logToEnd();
    // A click on Send would leave focus on the button; the next prompt starts in the box.
    boxRef.current?.focus();
    const giveBack = (code: string, budget?: { capUsd: number; spentUsd: number; botId?: string }, cap?: CapFigures) => {
      dispatch({ type: 'sendFailed', localId, code, ...(budget && { budget }), ...(cap && { cap }) });
      const limited = budget && (budget.botId ?? skillBotId);
      if (limited) onBotLimit?.(limited);
      setDraft((now) => (now === '' ? text : now));
      // P12-O3: the files stay with the message, unless main no longer keeps them.
      if (files.length === 0) return;
      if (code === 'NOT_FOUND') setAttachNote(t('chatAttachGone'));
      else setAttached((now) => (now.length === 0 ? files : now));
    };
    let id = state.threadId;
    if (!id) {
      const forBot = bot !== undefined;
      const created = room
        ? await createThread(bridge, text, { roomId: room.id })
        : await createThread(bridge, text, bot?.id, picksPayload(picks, forBot));
      if (!created.ok) return giveBack(created.code);
      id = created.threadId;
      if (!room && !bot) setThreadModelNow({ threadId: id, model: picks.model });
      if (!room) setThreadModeNow({ threadId: id, mode: picks.mode });
      if (bot) {
        setBotThread(id);
        setThreadBot({ threadId: id, botId: bot.id });
      }
      threadRef.current = id;
      createdHere.current = id;
      setCreatedId(id);
      // Composer: the apps the person turned off before the first message, set before it runs.
      if (!room && pendingOff.length > 0) {
        await setChatTools(bridge, id, pendingOff);
        setPendingOff([]);
      }
      dispatch({ type: 'created', threadId: id });
      onThreadCreated?.(id);
    }
    const sent = await sendPrompt(bridge, id, text, files.map((f) => f.id));
    if (!sent.ok) return giveBack(sent.code, sent.budget, sent.cap);
    const stored = sent.messageId;
    if (stored !== undefined) setStoredIds((now) => new Map(now).set(localId, stored));
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (slashMenu.onKeyDown(e)) return;
    if (mentions.onKeyDown(e)) return;
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    void submit();
  };

  const decide = useCallback(
    async (approvalId: string, decision: ApprovalDecision, always = false): Promise<boolean | undefined> => {
      if (!bridge) return undefined;
      dispatch({ type: 'deciding', approvalId });
      const r = await decideApproval(bridge, always ? { approvalId, decision, always: true } : { approvalId, decision });
      if (r.ok) {
        dispatch({ type: 'decided', approvalId, outcome: r.outcome });
        boxRef.current?.focus();
        return r.saved;
      }
      dispatch({ type: 'decideFailed', approvalId, code: r.code });
      return undefined;
    },
    [bridge],
  );

  const pickStarter = (text: string) => {
    setDraft(text);
    const box = boxRef.current;
    if (!box) return;
    box.focus();
    // Caret at the end, ready to add to the starter or send it.
    requestAnimationFrame(() => box.setSelectionRange(text.length, text.length));
  };

  const retry = () => {
    dispatch({ type: 'reload' });
    setAttempt((n) => n + 1);
  };

  if (!bridge || !live) {
    return (
      <section className="card chat" aria-labelledby={headingId}>
        <h2 id={headingId} className="title">
          {t('chatNew')}
        </h2>
        <p className="muted">{t('chatUnavailable')}</p>
      </section>
    );
  }

  const heading = loadedTitle ?? title ?? (threadId && threadId !== createdId ? '' : t('chatNew'));
  const showHome = Boolean(home) && !state.threadId && state.load === 'ready' && rows.length === 0;
  const phase = runPhase(state);
  // P2-F2: in a room the run line says whose turn it is and who waits.
  const turn = room && state.run?.botId ? { botId: state.run.botId, queued: state.queue } : null;
  const turnWords = turn
    ? [
        fillTemplate(t('roomTurnNow'), { name: speakerOf(turn.botId)?.name ?? t('roomSpeakerGone') }),
        turn.queued.length > 0 ? fillTemplate(t('roomTurnNext'), { names: names(turn.queued) }) : '',
      ]
        .filter(Boolean)
        .join(' ')
    : null;
  const status =
    turnWords !== null && phase && phase.kind !== 'waiting'
      ? turnWords
      : state.load === 'loading'
      ? t('chatLoading')
      : phase
        ? phase.kind === 'tool'
          ? fillTemplate(t('runTool'), { tool: phase.name })
          : t(PHASE_COPY[phase.kind])
        : state.notice
          ? t(NOTICE_COPY[state.notice])
          : '';
  const alert = state.approvals.some((a) => a.status === 'pending' && a.failures > 0)
    ? t('approvalSendFailed')
    : state.sendError === 'BUSY'
      ? t('chatBusy')
      : state.sendError && !state.budget && state.sendError !== 'ROOM_EMPTY'
        ? t('chatSendFailed')
        : null;
  const boxId = `${headingId}-box`;

  const approvalRow = (a: ApprovalEntry) => {
    const decision = a.status === 'approved' || a.status === 'denied' || a.status === 'expired' ? a.status : null;
    return (
      <OfferedApprovalCard
        // A failed decision remounts the card: buttons live again. Focus goes back to Deny only
        // if the person has not moved on (#35 MINOR); a card shown again never takes it.
        key={a.failures}
        bridge={bridge}
        approvalId={a.approvalId}
        onAlwaysAllow={() => decide(a.approvalId, 'approve', true)}
        focus={a.failures === 0 && !a.restored ? 'take' : 'ifIdle'}
        tool={a.tool}
        command={a.summary}
        risk={riskClassFor(a.tool)}
        decision={decision}
        busy={a.status === 'sending'}
        onApprove={() => void decide(a.approvalId, 'approve')}
        onDeny={() => void decide(a.approvalId, 'deny')}
      />
    );
  };
  const stepsLabel = t('toolsLabel');
  /**
   * P8-F2: a reply's questions can be answered while it is the chat's last message and nothing is
   * running or waiting to go; a later message of the person's answered them.
   */
  const lastUser = state.messages.findLastIndex((m) => m.role === 'user');
  const clarifyStateOf = (replyId: string): ClarifyState => {
    const at = state.messages.findIndex((m) => m.id === replyId);
    if (at < lastUser) return 'answered';
    return canSendNow && state.waiting.length === 0 && editing === null ? 'open' : 'waiting';
  };
  const answer = (text: string) => void submit(text);
  // P1.5-F2: only the rows the window plans are built; the rest are spacers.
  const renderRow = (row: LogRow, index: number) => {
    const className =
      row.kind === 'message'
        ? `chat-row chat-row--${row.message.role}`
        : row.kind === 'approval'
          ? 'chat-row chat-row--approval'
          : row.kind === 'note'
            ? 'chat-row chat-row--note'
            : 'chat-row chat-row--assistant';
    let body: ReactNode;
    if (row.kind === 'note') {
      body = <p className="chat-note-line">{row.text}</p>;
    } else if (row.kind === 'message') {
      const m = row.message;
      const editId = canEdit ? editableId(m) : undefined;
      body = (
        <>
          {room && m.role === 'assistant' && <SpeakerTag speaker={speakerOf(m.botId)} />}
          {m.steering && <p className="muted small chat-steer-label">{t('chatSteerNote')}</p>}
          {(m.text || m.role === 'user') && <Message role={m.role} text={m.text} />}
          {editId !== undefined && (
            <button type="button" className="btn chat-edit" aria-label={t('chatEditOne')} onClick={() => startEdit(m, editId)}>
              {t('chatEdit')}
            </button>
          )}
          {m.role === 'assistant' && (
            <ReplyExtras
              tools={m.tools}
              meta={m.meta}
              approvals={state.approvals}
              label={stepsLabel}
              details={details}
              clarify={clarifyStateOf(m.id)}
              onAnswer={answer}
            />
          )}
        </>
      );
    } else if (row.kind === 'approval') {
      body = approvalRow(row.approval);
    } else {
      const run = state.run;
      body = run && (
        <>
          {room && <SpeakerTag speaker={speakerOf(run.botId)} live />}
          {run.text && <Message role="assistant" text={run.text} streaming />}
          {run.text && <LiveSpeed text={run.text} firstTextAt={run.firstTextAt} />}
          <ReplyExtras
            tools={run.tools}
            meta={undefined}
            approvals={state.approvals}
            label={stepsLabel}
            details={details}
            clarify="waiting"
            onAnswer={answer}
          />
        </>
      );
    }
    return (
      <li
        key={row.key}
        ref={measureRow}
        data-vkey={row.key}
        className={className}
        aria-posinset={index + 1}
        aria-setsize={rows.length}
      >
        {body}
      </li>
    );
  };
  const hintId = `${headingId}-hint`;

  const closeJobForm = () => {
    setJobForm(false);
    if (!plan && !panelView) panel?.leave('plan');
  };
  const onTab = (tab: WorkTab) => panel?.open === true && panel.tab === tab;
  const codeShown = panel ? onTab('changes') : codeOpen;
  const hideCode = () => (panel ? panel.close() : setCodeOpen(false));
  const view = (request: FileViewRequest) => {
    setViewing(request);
    panel?.show('files');
  };
  const closeFile = () => {
    setViewing(null);
    panel?.leave('files');
  };
  // One header menu instead of a row of buttons; a chat without a git copy can start one here too.
  const menuItems: ChatMenuItem[] = [];
  if (state.threadId && !(job.job && isJobActive(job.job))) {
    const formShown = jobForm && (!panel || onTab('plan'));
    menuItems.push({
      id: 'job',
      label: t('jobStartOpen'),
      open: formShown,
      run: () => {
        if (formShown) return closeJobForm();
        setJobForm(true);
        panel?.show('plan');
      },
    });
  }
  if (bridge && state.threadId && !room) {
    menuItems.push(
      code.worktree
        ? { id: 'code', label: t('codeOpen'), open: codeShown, run: codeShown ? hideCode : showCode }
        : { id: 'code', label: t('cmdCode'), run: showCode },
    );
  }
  if (bridge && state.threadId && !room && code.worktree) {
    const shown = terminalOpen && (!panel || onTab('terminal'));
    menuItems.push({
      id: 'terminal',
      label: t('terminalOpen'),
      open: shown,
      run: () => {
        // Beside the chat, putting the terminal away keeps its shell; its own Close ends it.
        if (shown) return panel ? panel.close() : setTerminalOpen(false);
        setTerminalOpen(true);
        panel?.show('terminal');
      },
    });
  }
  // God mode (2026-12-17): its full-screen warning, for this chat or its bot.
  if (bridge && state.threadId && !room) menuItems.push({ id: 'god', label: t('godOpen'), run: () => setGodOpen(true) });
  // Agents (2026-12-19): how many helpers this chat's bot may start, and how many at once.
  if (bridge && state.threadId && !room) {
    menuItems.push({ id: 'helpers', label: t('agentsHelpersOpen'), open: helpersOpen, run: () => setHelpersOpen((o) => !o) });
  }
  if (threadId && onNewChat) menuItems.push({ id: 'new', label: t('chatNew'), run: onNewChat });

  /**
   * The composer's "+" menu (composer, 2026-12-19): sections with icons for what goes with the
   * message, where the chat works, the skills and connected apps it uses, and its mode and model.
   */
  const canAttach = (!queueing || attached.length > 0) && bridge !== null && bridge !== undefined && editing === null;
  const newChatPicks = !room && !state.threadId && !createdId;
  const openLinkBox = () => {
    setLinkOpen(true);
    requestAnimationFrame(() => linkRef.current?.focus());
  };
  const refreshTools = () => {
    if (!bridge || room) return;
    void getChatTools(bridge, state.threadId).then((tools) => {
      if (!tools) return;
      // A new chat keeps the apps the person turned off before its first message.
      setChatToolsView(state.threadId ? tools : tools.map((tool) => ({ ...tool, on: !pendingOff.includes(tool.id) })));
    });
  };
  const toggleTool = (id: string) => {
    const next = toggled(chatTools, id);
    setChatToolsView(next.tools);
    if (!bridge) return;
    if (state.threadId) {
      void setChatTools(bridge, state.threadId, next.off).then((tools) => {
        if (tools) setChatToolsView(tools);
      });
    } else setPendingOff(next.off);
  };
  const skillList = [...skillNames].sort((a, b) => a.localeCompare(b)).slice(0, 6);
  const plusSections: PlusSection[] = [
    {
      id: 'attach',
      label: t('composerSecAttach'),
      entries: canAttach
        ? [
            { id: 'files', icon: 'file', label: t('chatAttachFiles'), run: () => void attachFiles() },
            { id: 'images', icon: 'image', label: t('composerImages'), hint: t('composerImagesHint'), run: () => imageRef.current?.click() },
            { id: 'folder', icon: 'folder', label: t('chatAttachFolder'), run: () => void attachFiles('folder') },
            { id: 'link', icon: 'link', label: t('chatAttachLink'), run: openLinkBox },
          ]
        : [],
    },
    {
      id: 'work',
      label: t('composerSecWork'),
      entries: [
        ...(canAttach
          ? [
              { id: 'repo', icon: 'repo' as const, label: t('composerRepoLocal'), hint: t('composerRepoLocalHint'), run: () => void attachFiles('folder') },
              { id: 'repo-link', icon: 'repo' as const, label: t('composerRepoGithub'), run: openLinkBox },
            ]
          : []),
        ...(bridge && state.threadId && !room
          ? [{ id: 'code', icon: 'code' as const, label: code.worktree ? t('codeOpen') : t('cmdCode'), run: showCode }]
          : []),
        ...(bridge ? [{ id: 'open-file', icon: 'open' as const, label: t('composerOpenFile'), run: () => view({ pick: true }) }] : []),
      ],
    },
    {
      id: 'skills',
      label: t('composerSecSkills'),
      entries: bridge
        ? [
            ...skillList.map((name) => ({
              id: `skill:${name}`,
              icon: 'skill' as const,
              label: `/${name}`,
              checked: hasSkillRef(draft, name),
              keepOpen: true,
              run: () => {
                setDraft((now) => (hasSkillRef(now, name) ? withoutSkillRef(now) : withSkillRef(now, name)));
                setSlashNote(null);
              },
            })),
            { id: 'skills', icon: 'skill' as const, label: t('chatSkills'), run: () => setSkillsOwn(true) },
          ]
        : [],
    },
    ...(bridge && !room
      ? [
          {
            id: 'apps',
            label: t('composerSecApps'),
            entries: chatTools.map((tool) => ({
              id: `app:${tool.id}`,
              icon: 'app' as const,
              label: tool.name,
              hint: tool.local ? t('composerAppLocal') : undefined,
              checked: tool.on,
              keepOpen: true,
              run: () => toggleTool(tool.id),
            })),
            note: t('composerAppsNone'),
          },
        ]
      : []),
    {
      id: 'picks',
      label: t('composerSecPicks'),
      entries: newChatPicks
        ? [{ id: 'picks', icon: 'picks', label: t('chatPicksMenu'), checked: picksOpen, run: () => setPicksOpen((o) => !o) }]
        : !room && state.threadId
          ? [{ id: 'picks', icon: 'picks', label: t('chatPicksMenu'), checked: headPicksOpen, run: () => setHeadPicksOpen((o) => !o) }]
          : [],
    },
  ];
  // What a reply's visuals and file links may ask of this chat.
  const messageTools: MessageTools = {
    ...(bridge && state.threadId && !room && { openFile: (path: string) => view({ threadId: state.threadId as string, path }) }),
    ...(bridge && {
      frame: async (html: string) => {
        try {
          const answer = (await bridge.invoke('viz.frame', { html })) as { ok?: unknown; data?: { url?: unknown } } | null;
          return answer?.ok === true && typeof answer.data?.url === 'string' ? answer.data.url : null;
        } catch {
          return null;
        }
      },
    }),
  };
  return (
    <MessageToolsContext.Provider value={messageTools}>
    <section ref={chatHue} className="card chat" aria-labelledby={headingId} aria-busy={state.load === 'loading' || running}>
      {showHome && home ? (
        <h2 id={headingId} className="title chat-home-title">
          {home.title}
        </h2>
      ) : (
        <ChatHead
          headingId={headingId}
          title={
            room && heading === t('chatNew') ? (
              <BotTitle template={t('roomChatIn')} name={room.name} />
            ) : bot && heading === t('chatNew') ? (
              <BotTitle template={t('botChatWith')} name={bot.name} />
            ) : (
              <bdi>{heading}</bdi>
            )
          }
          name={
            heading !== t('chatNew') ? heading
            : room ? fillTemplate(t('roomChatIn'), { name: room.name })
            : bot ? fillTemplate(t('botChatWith'), { name: bot.name })
            : heading
          }
          bot={!room && avatar && skillBotId ? { id: skillBotId, name: speakerOf(skillBotId)?.name ?? bot?.name ?? '', avatar } : null}
          roomName={room ? room.name : null}
          standing={chatStanding(state, job.job, liveRun)}
          run={panelView}
          picks={
            state.threadId && !room
              ? {
                  label: botChat
                    ? fillTemplate(t('chatHeadMode'), { mode: modeName(currentMode) })
                    : fillTemplate(t('chatHeadModeModel'), { mode: modeName(currentMode), model: modelName }),
                  open: headPicksOpen,
                  onToggle: () => setHeadPicksOpen((o) => !o),
                }
              : null
          }
          menu={state.threadId || threadId ? menuItems : NO_ITEMS}
        />
      )}
      {room && room.members.length > 0 && (
        // The room's constellation: its members, the lead crowned. Said in words for everyone.
        <div className="chat-room">
          <RoomSky members={room.members} leadId={leadId} size="head" />
          <p className="chat-room-members">
            {fillTemplate(t('roomHeadMembers'), {
              names: names(room.members.map((m) => m.id)),
              lead: speakerOf(leadId)?.name ?? '',
            })}
          </p>
          {state.threadId && (
            <RoomOwner
              bridge={bridge}
              threadId={state.threadId}
              members={room.members}
              nameOf={(id) => speakerOf(id)?.name ?? t('roomSpeakerGone')}
              onOwner={onOwner}
            />
          )}
        </div>
      )}

      {headPicksOpen && state.threadId && !room && (
        <div className="chat-head-panel">
          <ChatPicks
            value={{ mode: currentMode, model: modelPick }}
            onChange={(next) => void changeHeadPicks(next)}
            forBot={botChat}
            costs={engineUsage}
          />
        </div>
      )}
      {helpersOpen && bridge && state.threadId && !room && (
        <HelperLimits bridge={bridge} threadId={state.threadId} onClose={() => setHelpersOpen(false)} />
      )}
      {(plan || jobForm || (activity && (state.threadId || panelView))) && (
        <WorkPanelSlot tab="plan" needsYou={askKey !== null}>
          <JobPanel
            state={job}
            formOpen={jobForm}
            onFormClose={closeJobForm}
            draft={draft}
            onOpenThread={onOpenThread}
            plan={planPays !== false}
            bot={avatar ? { color: avatar, id: chatBotId ?? undefined } : undefined}
          />
          {activity}
        </WorkPanelSlot>
      )}
      {(codeOpen || (panel && code.worktree)) && state.threadId && !room && (
        // Its changes are read once the tab is opened, not for every chat that has a git copy.
        <WorkPanelSlot tab="changes" lazy>
          <CodePanel
            bridge={bridge}
            threadId={state.threadId}
            worktree={code.worktree}
            onWorktree={code.setWorktree}
            // With a git copy the tab is always there, and the panel's own Close puts it away.
            onClose={
              panel && code.worktree
                ? undefined
                : () => {
                    setCodeOpen(false);
                    panel?.leave('changes');
                  }
            }
            onOpenConnections={onOpenConnections}
          />
        </WorkPanelSlot>
      )}
      {godOpen && bridge && state.threadId && !room && (
        <GodModeScreen
          bridge={bridge}
          threadId={state.threadId}
          botId={threadBot && threadBot.threadId === state.threadId ? threadBot.botId : null}
          onClose={() => setGodOpen(false)}
        />
      )}
      {terminalOpen && state.threadId && !room && code.worktree && (
        <WorkPanelSlot tab="terminal">
          <TerminalPanel
            key={state.threadId}
            bridge={bridge}
            threadId={state.threadId}
            onClose={() => {
              setTerminalOpen(false);
              panel?.leave('terminal');
            }}
          />
        </WorkPanelSlot>
      )}
      <BrowserPanel bridge={bridge} botId={room ? null : skillBotId} />

      {state.load === 'error' && (
        <SuhailNote
          action={
            <button type="button" className="btn" onClick={retry}>
              {t('retry')}
            </button>
          }
        >
          <p className="suhail-note-text">{t('chatLoadError')}</p>
        </SuhailNote>
      )}

      {state.load === 'loading' && <Skeleton variant="thread" />}

      {showHome && home?.body}
      {state.load === 'ready' && rows.length === 0 && !showHome && <ChatEmpty avatar={avatar ?? undefined} onPick={pickStarter} />}

      {rows.length > 0 && (
        <div className="chat-log-wrap">
          <ul
            ref={attachLog}
            className="chat-log"
            aria-label={t('chatMessages')}
            onScroll={onLogScroll}
            onFocus={(e) => {
              const key = (e.target as HTMLElement).closest<HTMLElement>('[data-vkey]')?.dataset.vkey ?? null;
              if (key !== focusKey) setFocusKey(key);
            }}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocusKey(null);
            }}
          >
            {logPlan.map((p) =>
              p.kind === 'gap' ? (
                <li key={p.key} className="chat-spacer" aria-hidden="true" style={{ blockSize: p.size }} />
              ) : (
                renderRow(rows[p.index] as LogRow, p.index)
              ),
            )}
          </ul>
          {(state.history.loading || state.history.failed) && (
            <div className="chat-older" aria-live="polite">
              <p className="chat-older-text">{t(state.history.failed ? 'chatOlderFailed' : 'chatOlderLoading')}</p>
              {state.history.failed && (
                <button type="button" className="btn" onClick={() => loadOlder(true)}>
                  {t('retry')}
                </button>
              )}
            </div>
          )}
          {!logPinned && (
            <button
              type="button"
              className="btn chat-jump"
              onClick={() => {
                logToEnd();
                boxRef.current?.focus();
              }}
            >
              <LineIcon name="chevron" className="chat-jump-icon" />
              {t('chatJumpLatest')}
            </button>
          )}
        </div>
      )}

      <div className="run-line" data-phase={phase?.kind ?? state.notice ?? undefined}>
        {(phase || state.load === 'loading') && (
          <WorkMark state={phase?.kind === 'waiting' ? 'waiting' : 'working'} className="run-line-mark" />
        )}
        <p role="status" className="run-line-text chat-notice">
          {status}
        </p>
      </div>

      {state.runError && (
        <SuhailNote>
          <p className="suhail-note-text">{t(RUN_ERROR_COPY[state.runError])}</p>
          {state.runErrorKept && <p className="suhail-note-aside">{t('runErrKept')}</p>}
        </SuhailNote>
      )}

      {state.budget && !state.budget.cap && (
        // P2-B5: the bot's daily budget, said calmly: what happened, when it resets, how to raise it.
        <SuhailNote tone="notice">
          <p className="suhail-note-text">
            {fillTemplate(
              t(
                room && state.budget.botId
                  ? state.budget.when === 'before'
                    ? 'budgetReachedBeforeRoom'
                    : 'budgetReachedDuringRoom'
                  : state.budget.when === 'before'
                    ? 'budgetReachedBefore'
                    : 'budgetReachedDuring',
              ),
              { cap: formatUsd(state.budget.capUsd), name: speakerOf(state.budget.botId)?.name ?? t('roomSpeakerGone') },
            )}
          </p>
        </SuhailNote>
      )}

      {state.budget?.cap && capNote.ready && (
        // P2-B7: the room's daily cap, in the same calm note, naming the room.
        <SuhailNote tone="notice">
          <p className="suhail-note-text">
            {capNote.room !== null
              ? fillTemplate(t(state.budget.when === 'before' ? 'roomCapReachedBefore' : 'roomCapReachedDuring'), {
                  room: capNote.room,
                  cap: formatUsd(state.budget.capUsd),
                })
              : fillTemplate(t(state.budget.when === 'before' ? 'capReachedBefore' : 'capReachedDuring'), {
                  cap: formatUsd(state.budget.capUsd),
                })}
          </p>
        </SuhailNote>
      )}

      {bridge && state.threadId && (
        // Accounts (owner, 2026-12-17): the chat moved to another account, or asks first.
        <AccountSwitchNotice bridge={bridge} threadId={state.threadId} running={running} />
      )}

      {state.sendError === 'ROOM_EMPTY' && (
        // P2-B2: every member left the room; nothing was sent and the prompt is back in the box.
        <SuhailNote tone="notice">
          <p className="suhail-note-text">{t('roomEmpty')}</p>
        </SuhailNote>
      )}

      {alert && (
        <p role="alert" className="sand chat-alert">
          {alert}
        </p>
      )}

      <form
        className="chat-composer"
        data-drop={dragOver || undefined}
        onSubmit={onSubmit}
        // Composer audit: files, folders and images dropped anywhere on the composer are attached.
        onDragOver={(e) => {
          if (!bridge || editing !== null || ![...e.dataTransfer.types].includes('Files')) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          if (!dragOver) setDragOver(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false);
        }}
        onDrop={(e) => {
          if (!bridge || editing !== null || e.dataTransfer.files.length === 0) return;
          e.preventDefault();
          setDragOver(false);
          void attachData(e.dataTransfer);
        }}
      >
        {dragOver && (
          <p className="chat-drop-hint" role="status">
            {t('chatAttachDropHint')}
          </p>
        )}
        {editing && (
          // P7-B1: what Send does now, and the way back.
          <div className="chat-editing" role="status">
            <p className="muted small">{t('chatEditing')}</p>
            <button type="button" className="btn" onClick={cancelEdit}>
              {t('chatEditCancel')}
            </button>
          </div>
        )}
        <label htmlFor={boxId} className="chat-label">
          {t('chatPromptLabel')}
        </label>
        <textarea
          id={boxId}
          ref={boxRef}
          className="chat-box"
          dir="auto"
          rows={3}
          value={draft}
          aria-describedby={hintId}
          {...mentions.boxProps}
          {...slashMenu.boxProps}
          onPaste={(e) => {
            // Composer audit: a pasted image or file is attached; pasted text stays text.
            if (!bridge || e.clipboardData.files.length === 0) return;
            e.preventDefault();
            void attachData(e.clipboardData);
          }}
          onChange={(e) => {
            setDraft(e.target.value);
            setSlashNote(null);
            mentions.sync(e.target.value, e.target.selectionStart);
            warmOnTyping();
          }}
          onSelect={(e) => mentions.sync(e.currentTarget.value, e.currentTarget.selectionStart)}
          onKeyDown={onKeyDown}
        />
        {mentions.list}
        {skillsOpen && bridge && (
          <SkillsPopup
            bridge={bridge}
            botId={skillBotId}
            onUse={(name) => {
              setSkillNames((now) => (now.has(name) ? now : new Set(now).add(name)));
              setDraft((now) => withSkillRef(now, name));
              setSlashNote(null);
              closeSkills();
              boxRef.current?.focus();
            }}
            onClose={closeSkills}
          />
        )}
        {slashMenu.list}
        {slashOpen && <ModelSlash current={currentModel} costs={engineUsage} onPick={(m) => void pickModel(m, draft)} />}
        {slashNote && (
          <p className="muted small chat-slash-note" role="status">
            {slashNote}
          </p>
        )}
        {linkOpen && (
          // Composer audit: an https page or a GitHub repository; main reads it, never the bot.
          <div className="chat-attach-link" role="group" aria-labelledby={`${boxId}-link`}>
            <label id={`${boxId}-link`} htmlFor={`${boxId}-link-input`} className="small">
              {t('chatAttachLinkLabel')}
            </label>
            <input
              id={`${boxId}-link-input`}
              ref={linkRef}
              type="url"
              inputMode="url"
              className="chat-attach-link-input"
              value={linkDraft}
              aria-describedby={`${boxId}-link-hint`}
              onChange={(e) => setLinkDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void attachLink();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  setLinkOpen(false);
                  boxRef.current?.focus();
                }
              }}
            />
            <p id={`${boxId}-link-hint`} className="muted small">
              {t('chatAttachLinkHint')}
            </p>
            <button type="button" className="btn btn-small" disabled={linkBusy || linkDraft.trim() === ''} onClick={() => void attachLink()}>
              {linkBusy ? t('chatAttachLinkReading') : t('chatAttachLinkAdd')}
            </button>
            <button
              type="button"
              className="btn btn-small"
              onClick={() => {
                setLinkOpen(false);
                boxRef.current?.focus();
              }}
            >
              {t('chatAttachLinkCancel')}
            </button>
          </div>
        )}
        <AttachedFiles
          files={attached}
          onRemove={(id) => setAttached((kept) => kept.filter((f) => f.id !== id))}
          onOpen={bridge ? (f) => view({ attachmentId: f.id }) : undefined}
        />
        {attachNote && (
          <p className="muted small chat-attach-note" role="status">
            {attachNote}
          </p>
        )}
        {!room && !state.threadId && !createdId && picksOpen && (
          <ChatPicks value={picks} onChange={setPicks} forBot={bot !== undefined} costs={engineUsage} />
        )}
        {queueNote && (
          <p className="muted small" role="status">
            {queueNote}
          </p>
        )}
        {!room && state.waiting.length > 0 && (
          <section className="chat-waiting" data-testid="chat-queue" aria-labelledby={`${boxId}-queue`}>
            <p id={`${boxId}-queue`} className="small">
              {fillTemplate(t('chatQueueTitle'), { count: String(state.waiting.length) })}
            </p>
            <p className="muted small">{running || state.notice === 'done' ? t('chatQueueHint') : t('chatQueueHeld')}</p>
            <ol>
              {state.waiting.map((w) => (
                <li key={w.id}>
                  <bdi className="chat-waiting-text" dir="auto">
                    {w.text}
                  </bdi>
                  {!w.id.startsWith(SENT_ID) && (
                    <button
                      type="button"
                      className="btn btn-small"
                      aria-label={fillTemplate(t('chatQueueRemoveOne'), { text: w.text.slice(0, 60) })}
                      onClick={() => void removeQueued(w)}
                    >
                      {t('chatQueueRemove')}
                    </button>
                  )}
                </li>
              ))}
            </ol>
            {!running && (
              <button type="button" className="btn" onClick={() => void sendNextQueued()}>
                {t('chatQueueSendNext')}
              </button>
            )}
          </section>
        )}
        {goalShown && goalOn && editing === null && (
          <p className="muted small chat-goal-note" role="status">
            {t('agentsGoalModeOn')}
          </p>
        )}
        <div className="chat-actions">
          <p id={hintId} className="muted small">
            {room && leadId && (
              // P2-F2: where an untagged message goes, before it goes there.
              <span className="room-hint">
                <LineIcon name="crown" />
                <span>
                  <BotTitle template={t('roomComposerHint')} name={speakerOf(leadId)?.name ?? ''} />
                </span>
              </span>
            )}
            {t('chatPromptHint')}
          </p>
          {/* Dec 17 tidy-up: Skills, Attach and the mode and model picks fold into one "+" menu, so
              the row is +, the mic and Send, and Send never wraps at 360px. */}
          <PlusMenu name={t('chatPlusMenu')} sections={plusSections} onOpen={refreshTools} />
          <input
            ref={imageRef}
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            multiple
            hidden
            tabIndex={-1}
            onChange={(e) => {
              const files = e.currentTarget.files;
              if (files && files.length > 0) void attachData({ files });
              e.currentTarget.value = '';
            }}
          />
          {goalShown && <GoalToggle on={goalOn} onChange={setGoalOn} disabled={job.busy} />}
          <MicButton
            bridge={bridge}
            disabled={!bridge}
            onText={(heard) => {
              setDraft((now) => withTranscript(now, heard));
              boxRef.current?.focus();
            }}
          />
          {queueing && !state.approvals.some((a) => a.status === 'pending') && (
            // P7-B1: beside Queue while a bot works; no bar of its own. Hidden while a card waits: a note can't reach the run then.
            <button type="button" className="btn" aria-disabled={!canQueue} title={t('chatSteerHelp')} onClick={() => void steerDraft()}>
              {t('chatSteer')}
            </button>
          )}
          {goalShown && goalOn && editing === null ? (
            <button type="submit" className="btn btn-primary" aria-disabled={draft.trim() === '' || job.busy}>
              {t('agentsGoalSend')}
            </button>
          ) : (
            <button type="submit" className="btn btn-primary" aria-disabled={queueing ? !canQueue : !canSend}>
              {queueing ? t('chatQueue') : t('chatSend')}
            </button>
          )}
        </div>
      </form>
      {viewing && bridge && (
        <WorkPanelSlot tab="files">
          <FileViewer bridge={bridge} request={viewing} onClose={closeFile} onKeep={setViewing} chat={state.threadId} />
        </WorkPanelSlot>
      )}
    </section>
    </MessageToolsContext.Provider>
  );
}

/**
 * P2-B7: the name of the room whose cap a note is about (room.get). `ready` once main answered
 * (or failed: the note then reads without a name); a routine cap has no room to name.
 */
function useCapRoomName(
  bridge: MajarraBridge | null | undefined,
  cap: { scope: 'room' | 'routine'; scopeId: string } | undefined,
): { ready: boolean; room: string | null } {
  const roomId = cap?.scope === 'room' ? cap.scopeId : null;
  const [answer, setAnswer] = useState<{ roomId: string; name: string | null } | null>(null);
  useEffect(() => {
    if (roomId === null || !bridge) return;
    let live = true;
    void (async () => {
      let name: string | null;
      try {
        const res = (await bridge.invoke('room.get', { roomId })) as { ok?: unknown; data?: unknown } | null;
        name = res?.ok === true ? (readRoom(res.data)?.name ?? null) : null;
      } catch {
        name = null;
      }
      if (live) setAnswer({ roomId, name });
    })();
    return () => {
      live = false;
    };
  }, [bridge, roomId]);
  if (!cap) return { ready: false, room: null };
  if (roomId === null || !bridge) return { ready: true, room: null };
  return answer?.roomId === roomId ? { ready: true, room: answer.name } : { ready: false, room: null };
}
