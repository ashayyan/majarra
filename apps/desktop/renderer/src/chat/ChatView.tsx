import { useCallback, useContext, useEffect, useEffectEvent, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, use, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import type { MajarraBridge, ThreadSummary } from '../bridge';
import { BoardTab } from '../boards/BoardTab';
import type { BoardTarget } from '../boards/BoardsScreen';
import { DiagramBlock } from '../boards/DiagramBlock';
import { KeepButton } from '../boards/KeepButton';
import { BOARDS_READY } from '../boards/ready';
import { APP_LANG, useT, type MessageKey } from '../i18n';
import { ApprovalRecord, approvalScope, type ApprovalCardDecision } from '../approval/ApprovalCard';
import { NeverNote } from '../approval/NeverNote';
import { OfferedApprovalCard } from '../approval/OfferedApprovalCard';
import { riskClassFor } from '../approval/riskClass';
import { createThread, decideApproval, forkThread, sendPrompt, setThreadModel, type ApprovalDecision } from './api';
import { deleteChat, nameAfter } from './essentialsApi';
import { QUEUED_ID, runPhase, SENT_ID, type CapFigures, type ChatMessage, type RunPhase } from './chatState';
import { activityView } from './activity';
import { BrowserPanel } from '../browser/BrowserPanel';
import type { RunPanelSnapshot } from '../runpanel/RunPanel';
import { fillTemplate } from '../galaxy/model';
import { useHue } from '../planets/useHue';
import type { PlanetColor } from '../planets/looks';
import { Planet } from '../planets/Planet';
import { WorkMark } from '../states/WorkMark';
import { Skeleton } from '../states/Skeleton';
import { LoadError } from '../states/Blocks';
import { ChatEmpty } from './ChatEmpty';
import { botTurn } from './chatText';
import { ChatNotes } from './ChatNotes';
import { RoomChip, RoomDialog, useRoomLeft } from './ContextMeter';
import { ChatLog, logRows, type ChatLogHandle } from './ChatLog';
import { BotTitle } from '../bots/BotTitle';
import { LineIcon } from '../icons/LineIcon';
import { AskPick, needsSetting, picksPayload } from './ChatPicks';
import { AS_SET, type ModelChoice } from './modelChoice';
import { ModelPick, TeamModel } from './ModelPick';
import type { ClarifyState } from './ChatCards';
import { SLASH_COMMANDS, typingModel, unescapeSlash, withSkillRef, type SlashCommand } from './slash';
import { useSlashMenu } from './SlashMenu';
import { SkillsPopup } from '../skills/SkillsPopup';
import { listSkills } from '../skills/api';
import { ModelSlash } from './ModelSlash';
import { routeRoomMessage } from '../rooms/mentions';
import { RoomOwner } from '../rooms/RoomOwner';
import { RoomMembers, type Speaker } from '../rooms/RoomSky';
import { useMentions } from '../rooms/useMentions';
import { useJob } from '../jobs/useJob';
import { JobPanel } from '../jobs/JobPanel';
import { Composer } from './Composer';
import { GoalBar } from './GoalBar';
import { JobAsk, yesNoBlock } from './JobAsk';
import { ResultCard } from './ResultCard';
import { toolWords } from './toolWords';
import { useGoalEnd } from './useGoalEnd';
import { usePayers } from './usePayers';
import { HelperLimits } from './HelperLimits';
import { isJobActive, startJob } from '../jobs/api';
import { CodePanel, useWorktree } from '../code/CodePanel';
import type { ChatMenuItem } from './ChatMenu';
import { ChatHead, chatStanding } from './ChatHead';
import { WorkPanelSlot } from '../shell/WorkPanel';
import type { LiveRun } from '../shell/liveRuns';
import { focusQuestion } from '../keymap/useKeymap';
import { useThisWorkPanel, WorkPanelContext, type WorkTab } from '../shell/workPanelStore';
import { keptFile } from '../fileview/FileViewer';
import type { FileViewRequest } from '../fileview/api';
import { Message } from '../messages/Message';
import { MessageToolsContext, type MessageTools } from '../messages/messageTools';
import { GodDoorContext, type ChatMaker } from '../godmode/door';
import { GodReport } from '../godmode/GodReport';
import { HELD } from '../godmode/HeldKey';
import { PastedKeyNotice } from '../godmode/PastedKeyNotice';
import { GOD_READY } from '../godmode/ready';
import { useGodOn } from '../godmode/useGodOn';
import { useGodReport } from '../godmode/useGodReport';
import { useParked } from '../godmode/useParked';
import { LIBRARY_READY } from '../library/ready';
import { PictureResult } from '../research/PictureResult';
import { researchPlus } from '../research/plus';
import { RESEARCH_READY } from '../research/ready';
import { ResearchChip } from '../research/ResearchChip';
import { SourceList } from '../research/SourceList';
import { SourceMark } from '../research/SourceMark';
import { FilesTab } from '../sheets/FilesTab';
import { sheetPlus } from '../sheets/plus';
import { CompareReply } from '../teams/CompareReply';
import { teamPlus } from '../teams/plus';
import { TEAMS_READY } from '../teams/ready';
import { TeamChip } from '../teams/TeamChip';
import { TeamPanel } from '../teams/TeamPanel';
import { useChatTeam } from '../teams/useChatTeam';
import { useFamilyApproval } from '../teams/useFamilyApproval';
import { ReadAloudButton } from '../voice/ReadAloudButton';
// Speed pass: the terminal loads apart from the start (screens.ts).
import { TerminalPanel } from '../screens';
import { useEngineUsage } from '../usage/RunCostLine';
import { useChatPlan } from '../usage/useChatPlan';
import { withTranscript } from '../voice/api';
import { PlanButton } from './PlanButton';
import { PlanCard } from './PlanCard';
import type { PickHandle } from './PickMenu';
import { PlanLine, PlanRefused } from './PlanNotes';
import { promptPlus } from './plus';
import type { PlusContext } from './PlusMenu';
import { CHAT_READY } from './ready';
import { RenameField } from './RenameField';
import { ReplyActions } from './ReplyActions';
import { SavedPrompts } from './SavedPrompts';
import { askOnSide, openSideChat } from './sideChats';
import { SidePanel } from './SidePanel';
import { typeIn } from './typeIn';
import { useAtMenu } from './useAtMenu';
import { AttachTray, useAttachments } from './useAttachments';
import { useChatRun } from './useChatRun';
import { useChatSettings, useSlashCommands } from './useChatSettings';
import { useChatActions } from './useChatActions';
import { useBoxWords, useKeepWords } from './keptWords';
import { useJumpTo, type Jump } from './useJumpTo';
import { useLongPaste } from './useLongPaste';
import { usePlanMode } from './usePlanMode';
import { usePlusSections } from './usePlusSections';
import { useRecall } from './useRecall';
import { useReplyNumbers } from './useReplyNumbers';
import { useQueue, WaitingList } from './Waiting';
import { useWarmEngine } from './useWarmEngine';
import { Versions } from './Versions';

/** A room thread (P2-F2): its live members, in room order, and the lead. */
export interface RoomChat {
  id: string;
  name: string;
  members: readonly Speaker[];
  leadId: string | null;
}

const LIST = new Intl.ListFormat(APP_LANG, { type: 'conjunction', style: 'long' });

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
   * under its title. The composer comes after it, then `below`: the first prompt starts a plain chat here.
   */
  home?: { title: string; body: ReactNode; below?: ReactNode } | undefined;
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
  /** Opens the accounts, for an engine that signed the person out. */
  onSignIn?: (() => void) | undefined;
  /** Stops this chat's run and nothing else. */
  onStop?: ((threadId: string) => void) | undefined;
  /** A message to bring on screen, found by a search. */
  jumpTo?: Jump | undefined;
  /** The chat as the list has it: its name now, and whether it is pinned. */
  thread?: ThreadSummary | undefined;
  /** The chats this one is a version of, itself among them, oldest first (versionsOf). */
  versions?: readonly string[] | undefined;
  /** Its name, pin or place changed here. */
  onChanged?: (() => void) | undefined;
  /** These chats are gone: this one, with its helpers. */
  onDeleted?: ((threadIds: readonly string[]) => void) | undefined;
  /** Gives a board the main surface. Left out until Boards is ready. */
  onOpenBoard?: ((target: BoardTarget) => void) | undefined;
  /** Gives the open file the main surface. Left out until the Library is ready. */
  onFullView?: ((request: FileViewRequest) => void) | undefined;
  /** Makes the chat before its first message, for God mode's form. Null once it is saved, and in a room. */
  maker?: RefObject<ChatMaker | null> | undefined;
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
  onSignIn,
  onStop,
  jumpTo,
  thread,
  versions,
  onChanged,
  onDeleted,
  onOpenBoard,
  onFullView,
  maker,
}: ChatViewProps) {
  const t = useT();
  const headingId = useId();
  const chat = useChatRun(bridge, threadId, { room: room !== undefined, known: liveRun });
  const { state, dispatch, info } = chat;
  const { draft, setDraft, before } = useBoxWords(bridge, state.threadId, initialDraft);
  const [viewing, setViewing] = useState<FileViewRequest | null>(() => keptFile(threadId));
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const logRef = useRef<ChatLogHandle>(null);
  const logToEnd = useCallback(() => logRef.current?.toEnd(), []);
  const attach = useAttachments(bridge, boxRef);
  // Messages sent from here with files: sent again as they are, the files would be missing.
  const [withFiles, setWithFiles] = useState<ReadonlySet<string>>(() => new Set());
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
  /** P7-B1: a prompt sent from this view, by its local id, to its stored id (from thread.send). */
  const [storedIds, setStoredIds] = useState<ReadonlyMap<string, string>>(() => new Map());
  /** P7-B1: messages kept after an edit from here: their ids are the source chat's, not this one's. */
  const [sourceIds, setSourceIds] = useState<ReadonlySet<string>>(() => new Set());
  /** P7-B1: the prompt being edited: its id on screen and its stored id. */
  const [editing, setEditing] = useState<{ viewId: string; messageId: string } | null>(() => (before?.editing ? { viewId: before.editing, messageId: before.editing } : null));

  const live = Boolean(bridge?.onRunEvent);

  const planMode = usePlanMode(CHAT_READY && !room ? bridge : null, state.threadId);
  const openGod = use(GodDoorContext);
  const godReport = useGodReport(GOD_READY ? bridge : null, state.threadId, bot?.id);
  const chatTeam = useChatTeam(TEAMS_READY && !room ? bridge : null, state.threadId);
  const inTeam = chatTeam.on !== null;
  // The same steps that put this chat under Needs you in the sidebar.
  const parked = useParked(GOD_READY ? bridge : null, useMemo(() => (thread ? [thread] : []), [thread]));
  const familyAsk = useFamilyApproval({ bridge: TEAMS_READY && !room ? bridge : null, threadId: state.threadId, onAnswered: () => boxRef.current?.focus() });
  // Web research for the next message only.
  const [research, setResearch] = useState(false);

  // P11-F1: goal mode on a saved thread; the panel sits between the header and the log.
  /** A chat made for God mode's form still has its stand-in name: its first words name it. */
  const unnamed = !room && state.load === 'ready' && state.messages.length === 0 && thread?.title === t('logKindGod');
  const nameIt = (words: string) => {
    if (bridge && state.threadId !== null && unnamed) void nameAfter(bridge, state.threadId, words);
  };
  const job = useJob(bridge, state.threadId, nameIt);
  const [jobForm, setJobForm] = useState(false);
  // Agents (2026-12-19): the composer's Goal mode, and the header's helper limits.
  const [goalOn, setGoalOn] = useState(before?.goal ?? false);
  const [goalStarting, setGoalStarting] = useState(false);
  /** Main held the goal back: a key stands in its words. */
  const [goalHeld, setGoalHeld] = useState(false);
  /** The words that came back into the box were held for a key before the person looked at something else. */
  const [heldBefore, setHeldBefore] = useState(before?.held ?? false);
  if (heldBefore && draft === '') setHeldBefore(false);
  const [helpersOpen, setHelpersOpen] = useState(false);
  // Goal mode is offered where no goal is in progress (a room's chat has no single bot), and not while the bot only plans.
  const goalShown = Boolean(bridge && !room && !planMode.on && !(job.job && isJobActive(job.job)));
  // The panel beside the chat; null where a chat stands on its own, and then its parts show in place.
  const panel = useThisWorkPanel();
  // A plan opens the panel by itself, once per chat; so does each question it cannot go on without.
  const openPlan = useEffectEvent((key: string) => panel?.once(key, 'plan'));
  // What the person looks at in the panel stays: the line over the message box says the plan is ready.
  const openDraft = useEffectEvent((key: string) => panel?.open === false && openPlan(key));
  const plan = job.job;
  const draftId = planMode.plan?.status === 'draft' ? planMode.plan.id : null;
  /** The plan the person is writing changes for: the message box says what its words do. */
  const [changing, setChanging] = useState<string | null>(null);
  useEffect(() => {
    if (draftId !== null) openDraft(`draft:${draftId}`);
  }, [draftId]);
  const planKey = plan && isJobActive(plan) ? `plan:${plan.threadId}` : null;
  // A yes or no is asked right over the message box; anything else is answered in the plan.
  const yesNo = yesNoBlock(plan);
  const askKey = plan?.status === 'blocked' && plan.block && !yesNo ? `ask:${plan.id}:${plan.block.question.slice(0, 80)}` : null;
  useEffect(() => {
    if (planKey) openPlan(planKey);
    if (askKey) openPlan(askKey);
  }, [planKey, askKey]);

  // In a narrow window the panel covers the chat: a question that came meanwhile could not take the
  // focus, so it gets it when the panel goes, after the panel gave it to its switch.
  const questionWaits = yesNo !== null || state.approvals.some((a) => a.status === 'pending');
  const panelCovers = useContext(WorkPanelContext)?.onlyAsked === true && panel?.open === true;
  const uncovered = useEffectEvent(() => {
    if (questionWaits) focusQuestion();
  });
  useEffect(() => {
    if (!panelCovers) return undefined;
    return () => void requestAnimationFrame(uncovered);
  }, [panelCovers]);

  // App stops passing `bot` once a chat is saved; from then on main says whose it is.
  const botChat = bot !== undefined || info?.botId !== undefined;
  const settings = useChatSettings({
    bridge,
    chat,
    botChat,
    setDraft,
    boxRef,
    toEnd: logToEnd,
    // The engine was why the chat could not be held to a plan: with another one that is asked for again.
    onModel: () => {
      if (planMode.refused === 'ENGINE') planMode.setOn(true);
    },
  });
  const { setNote: setSlashNote } = settings;
  useJumpTo({ jump: jumpTo, state, loadOlder: chat.loadOlder, toRow: (id) => logRef.current?.toRow(id), onGone: () => setSlashNote(t('chatJumpGone')) });
  const [renaming, setRenaming] = useState(false);
  const actions = useChatActions({
    bridge: CHAT_READY ? bridge : null,
    thread,
    rename: () => setRenaming(true),
    onChanged: () => onChanged?.(),
    onDeleted: (ids) => onDeleted?.(ids),
  });
  // P8-F2: `/model` in the box opens the picker over it, with the same costs.
  const slashOpen = !room && !inTeam && typingModel(draft);
  const modelRef = useRef<PickHandle>(null);
  const engineUsage = useEngineUsage(!room && !botChat && bridge ? bridge : null);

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
  const threadBotId = info?.botId ?? null;
  const chatBotId = bot?.id ?? threadBotId;
  const godOn = useGodOn(GOD_READY && !room ? bridge : null, state.threadId, chatBotId);
  const keyed = usePayers(bridge, room !== undefined);
  const planPays = useChatPlan(bridge, {
    ready: state.threadId === null || info !== null || chat.createdId === state.threadId,
    engine: info?.engine ?? null,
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
  const roomLeft = useRoomLeft(CHAT_READY && !room ? bridge : null, state.threadId, running);
  const [roomLeftOpen, setRoomLeftOpen] = useState(false);
  // P7-F1: the chat's own git copy, read again when a reply ends; its panel opens from the header
  // button (only once the chat has a copy) or from the palette.
  const code = useWorktree(bridge, room ? null : state.threadId, running);
  const [codeOpen, setCodeOpen] = useState(false);
  // P7-B6: the person's own terminal in the chat's git copy; closing it ends the shell.
  const [terminalOpen, setTerminalOpen] = useState(false);
  // A deleted copy closes it, so a new copy never starts a shell without a press.
  if (terminalOpen && !code.worktree) setTerminalOpen(false);
  // Skills pop-up: the composer's Skills button or `/skills`, or the palette (skillsAsked).
  const [skillsOwn, setSkillsOwn] = useState(false);
  const skillsOpen = skillsOwn || skillsAsked;
  const closeSkills = () => {
    setSkillsOwn(false);
    onSkillsClosed?.();
  };
  const chatHue = useHue(avatar);
  // The skills this chat can name with `/name` (its bot's and shared), so the slash menu does not
  // call them unknown. Read again each time the pop-up closes, since it can add or turn off skills.
  const [skillNames, setSkillNames] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    if (!bridge || skillsOpen) return;
    let live = true;
    void listSkills(bridge, chatBotId).then((answer) => {
      if (live && answer.ok) setSkillNames(new Set(answer.value.map((s) => s.name)));
    });
    return () => {
      live = false;
    };
  }, [bridge, chatBotId, skillsOpen]);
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

  const warmOnTyping = useWarmEngine(
    bridge,
    bridge && state.load === 'ready' && !running ? state.threadId : null,
    state.load === 'ready' && threadId === state.threadId ? threadId : null,
  );

  const canSendNow = live && !running && state.load === 'ready';
  const canSend = canSendNow && draft.trim() !== '';
  // P7-B1: while the bot answers, a new message waits in the queue (files go with a sent message only).
  const queueing = running && !room && state.threadId !== null;
  const canQueue = live && queueing && state.load === 'ready' && draft.trim() !== '' && attach.files.length === 0;
  const queue = useQueue({ bridge, chat, draft, setDraft, canQueue, boxRef, toEnd: logToEnd });
  const heldForKey = state.sendError === HELD || goalHeld || queue.held !== null || heldBefore;
  useKeepWords(bridge, state.threadId, { text: draft, held: heldForKey, goal: goalOn, editing: editing?.messageId ?? null });
  // The run a stop was asked for: its button says so until the run ends.
  const [stopFor, setStopFor] = useState<string | null>(null);
  const runKey = panelView?.live ? panelView.key : null;
  const stopping = running && runKey !== null && stopFor === runKey;
  const goalEnd = useGoalEnd(plan, state.messages, state.load === 'ready' && !running);
  /** The approval whose Always allow could not be saved: its record says so. */
  const [notSaved, setNotSaved] = useState<string | null>(null);

  const numbersOf = useReplyNumbers(bridge, state.threadId, state.messages);
  const rows = logRows(state, settings.notes, goalEnd, notSaved);

  /**
   * P7-B1: edit from here. The chat on screen keeps the words before the edited prompt and sends the
   * new words; main puts them in a new chat and the source chat stays as it was. A refusal brings
   * the source back on screen with the edit still in the box.
   */
  const forkFrom = async (edit: { viewId: string; messageId: string }, secretOk: boolean) => {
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
    chat.hold();
    const r = await forkThread(bridge, source, edit.messageId, text, secretOk);
    const early = chat.release(r.ok ? r.threadId : null);
    if (!r.ok) {
      dispatch({ type: 'forkFailed', ...before, code: r.code });
      setDraft((now) => (now === '' ? text : now));
      setEditing(edit);
      return;
    }
    setSourceIds((now) => new Set([...now, ...before.messages.map((m) => m.id)]));
    setStoredIds((now) => new Map(now).set(localId, r.messageId));
    // The fork keeps the source's bot, mode and model.
    chat.moveTo(r.threadId, { model: '', mode: null, ...info });
    chat.setTitle(r.title);
    dispatch({ type: 'created', threadId: r.threadId });
    if (early.length > 0) dispatch({ type: 'events', events: early, at: performance.now() });
    onThreadCreated?.(r.threadId);
  };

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
    attach.clear();
    boxRef.current?.focus();
  };
  const cancelEdit = () => {
    setEditing(null);
    setDraft('');
    boxRef.current?.focus();
  };

  const showPanelTab = panel?.show;
  /** Opens the side chat, and asks these words in it. */
  const openSide = (words: string) => {
    const id = state.threadId;
    if (!bridge || id === null) return;
    openSideChat(bridge, id);
    showPanelTab?.('side');
    if (words !== '') void askOnSide(bridge, id, words);
  };
  const saved = CHAT_READY && state.threadId !== null && !room;

  /** The slash commands this chat offers: one whose screen is not here is left out. */
  const slashCommands: readonly SlashCommand[] = SLASH_COMMANDS.filter(
    (c) =>
      (c.name !== 'plan' || (CHAT_READY && !room)) &&
      ((c.name !== 'side' && c.name !== 'compact') || saved) &&
      (c.name !== 'new' || onNewChat !== undefined) &&
      (c.name !== 'attach' || bridge !== null) &&
      (c.name !== 'skills' || bridge !== null) &&
      (c.name !== 'help' || onOpenHelp !== undefined),
  );
  const runSlash = useSlashCommands({
    settings,
    room: room !== undefined,
    team: inTeam,
    botChat,
    saved: state.threadId !== null,
    commands: slashCommands,
    skillNames,
    setDraft,
    run: {
      // The words after it are the message to plan for: they stay, and the person sends them.
      plan: (words) => {
        planMode.setOn(true);
        setDraft(words);
      },
      side: openSide,
      compact: () => void roomLeft.compact().then((said) => setSlashNote(t(said))),
      new: () => onNewChat?.(), attach: () => void attach.pick(), skills: () => setSkillsOwn(true), help: () => onOpenHelp?.(),
    },
  });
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
  const canAttach = (!queueing || attach.files.length > 0) && editing === null;
  const extras = CHAT_READY ? bridge : null;
  const at = useAtMenu({
    bridge: extras,
    on: !room,
    threadId: state.threadId,
    botId: botChat ? (chatBotId ?? '') : null,
    draft,
    setDraft,
    boxRef,
    attach: canAttach ? attach : null,
    choice: settings.choice,
    onModel: inTeam ? null : settings.pickModel,
  });
  const paste = useLongPaste({ bridge: extras, attach, draft, boxRef });
  const recall = useRecall({ messages: state.messages, draft, setDraft });
  const [promptsOpen, setPromptsOpen] = useState(false);
  const view = useCallback(
    (request: FileViewRequest) => {
      setViewing(request);
      showPanelTab?.('files');
    },
    [showPanelTab],
  );
  const plusContext: PlusContext | null = bridge && {
    bridge,
    threadId: state.threadId,
    botId: chatBotId,
    roomId: room?.id ?? null,
    busy: running,
    openTab: (tab) => panel?.show(tab),
    openFile: view,
    setDraft,
    setResearch,
    pickTeam: () => chatTeam.setPicking(true),
    openPrompts: () => setPromptsOpen(true),
    openSide: () => openSide(''),
  };
  const showCodeRow = bridge && state.threadId && !room;
  const plus = usePlusSections({
    bridge,
    threadId: state.threadId,
    room: room !== undefined,
    canAttach: canAttach && bridge !== null,
    attach,
    code: showCodeRow ? { label: code.worktree ? t('codeOpen') : t('cmdCode'), run: showCode } : null,
    onOpenFile: () => view({ pick: true }),
    draft,
    setDraft,
    skillNames,
    tools: plusContext
      ? [
          ...(LIBRARY_READY ? sheetPlus(plusContext) : []),
          ...(TEAMS_READY ? teamPlus(plusContext) : []),
          ...(CHAT_READY ? promptPlus(plusContext) : []),
          ...(RESEARCH_READY ? researchPlus(plusContext) : []),
        ]
      : [],
    onSkills: () => setSkillsOwn(true),
    onUsed: () => setSlashNote(null),
  });

  /** Agents (2026-12-19): with Goal mode on, Send starts a goal from the message instead. */
  /** The chat the first message or goal goes in, with the picks made before it. */
  const newChat = async (text: string, secretOk = false) => {
    if (!bridge) return { ok: false as const, code: 'IPC_ERROR' };
    const created = room
      ? await createThread(bridge, text, { roomId: room.id }, undefined, secretOk)
      : await createThread(bridge, text, bot?.id, picksPayload(settings.picks, bot !== undefined), secretOk);
    if (!created.ok) return created;
    if (room) return { ...created, runsOn: AS_SET, refused: null, held: true };
    // Composer: the apps the person turned off before the first message, set before it runs.
    await Promise.all([plus.settle(created.threadId), chatTeam.settle(created.threadId)]);
    const { choice } = settings.picks;
    let runsOn = choice;
    let refused: string | null = null;
    if (needsSetting(choice, bot !== undefined)) {
      const set = await setThreadModel(bridge, created.threadId, choice, AS_SET);
      runsOn = set.ok ? set.choice : AS_SET;
      refused = set.ok ? null : set.code;
    }
    // Whether an engine can be held to a plan depends on which one it is, so this comes after it.
    return { ...created, runsOn, refused, held: await planMode.settle(created.threadId) };
  };
  const openChat = (id: string, runsOn: ModelChoice) => {
    chat.moveTo(id, { model: runsOn.model, engine: runsOn.engine ?? undefined, effort: runsOn.effort ?? undefined, mode: room ? null : settings.picks.mode, botId: bot?.id });
    dispatch({ type: 'created', threadId: id });
    onThreadCreated?.(id);
  };
  /** The same for a chat whose bot may have said its first words already. */
  const openHeld = (created: { threadId: string; runsOn: ModelChoice }) => {
    const early = chat.release(created.threadId);
    openChat(created.threadId, created.runsOn);
    if (early.length > 0) dispatch({ type: 'events', events: early, at: performance.now() });
  };
  /** Nothing went into it, so no empty chat stays in the list: the words and the picks wait in the new chat. */
  const dropNew = (id: string) => {
    if (bridge) void deleteChat(bridge, id, false);
  };
  useImperativeHandle<ChatMaker | null, ChatMaker | null>(maker, () => {
    if (state.threadId !== null || room) return null;
    return async (name) => {
      chat.hold();
      const created = await newChat(name);
      if (!created.ok) {
        chat.release(null);
        return null;
      }
      if (created.refused !== null) {
        chat.release(null);
        dropNew(created.threadId);
        settings.refused(created.refused);
        return 'told';
      }
      return { threadId: created.threadId, keep: () => openHeld(created), drop: () => void chat.release(null) };
    };
  });

  const startGoal = async (secretOk = false) => {
    const goal = draft.trim();
    if (goal === '' || job.busy || goalStarting || !bridge) return;
    setSlashNote(null);
    setGoalHeld(false);
    // A goal starts from words alone: the files stay, and the person decides.
    if (attach.files.length > 0) return setSlashNote(t('agentsGoalFiles'));
    const said = secretOk ? { secretOk: true as const } : {};
    let started: boolean;
    let held = false;
    if (state.threadId)
      started = await job.start(goal, undefined, true, said, () => {
        held = true;
      });
    else {
      // From Home or a new chat: the chat first, then the goal in it. It is read once the chat is open.
      // The bot may say its first words before that.
      setGoalStarting(true);
      chat.hold();
      const created = await newChat(goal, secretOk);
      started = created.ok && created.refused === null && (await startJob(bridge, { threadId: created.threadId, goal, persist: true, ...said })).ok;
      if (created.ok && started) openHeld(created);
      else chat.release(null);
      if (created.ok && !started) dropNew(created.threadId);
      setGoalStarting(false);
      if (created.ok && created.refused !== null) return settings.refused(created.refused);
      held = !created.ok && created.code === HELD;
    }
    if (started) {
      setDraft((now) => (now.trim() === goal ? '' : now));
      setGoalOn(false);
    } else if (held) setGoalHeld(true);
    else setSlashNote(t('agentsGoalFailed'));
  };

  /**
   * Send the box's words, or `override` (P8-F2: a clarify card's answer, sent as the person's next
   * message; the box and its files stay as they are). `secretOk`: the person read that it looks like
   * a secret and wants it sent.
   */
  const submit = async (override?: string, secretOk = false) => {
    const own = override === undefined;
    if (own && runSlash(draft)) return;
    if (own && goalShown && goalOn && !editing) return void startGoal(secretOk);
    if (own && editing) return forkFrom(editing, secretOk);
    if (own && queueing) return void queue.queue(secretOk);
    if (!bridge || (own ? !canSend : !canSendNow || override.trim() === '')) return;
    // `//words` goes as `/words`: the way to send a message that starts with a slash.
    const text = own ? unescapeSlash(draft) : override;
    const files = own ? [...attach.files] : [];
    const withResearch = own && research;
    const localId = `local-${crypto.randomUUID()}`;
    if (files.length > 0) setWithFiles((now) => new Set(now).add(localId));
    setSlashNote(null);
    planMode.goOn();
    if (own) {
      setGoalHeld(false);
      queue.letGo();
      setDraft('');
      setResearch(false);
      attach.clear();
      paste.drop();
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
      const limited = budget && (budget.botId ?? chatBotId);
      if (limited) onBotLimit?.(limited);
      setDraft((now) => (now === '' ? text : now), code === HELD);
      if (withResearch) setResearch(true);
      // P12-O3: the files stay with the message, unless main no longer keeps them.
      if (files.length === 0) return;
      if (code === 'NOT_FOUND') attach.setNote(t('chatAttachGone'));
      else attach.setFiles((now) => (now.length === 0 ? files : now));
    };
    let id = state.threadId;
    if (!id) {
      const created = await newChat(text, secretOk);
      if (!created.ok) return giveBack(created.code);
      // The person asked for a plan first: nothing goes to a bot that would start on the work.
      if (created.refused !== null || !created.held) {
        giveBack(created.refused ?? 'PLAN_MODE');
        dropNew(created.threadId);
        // Its words are back in the box, and nothing ran on a model the person did not pick.
        if (created.refused !== null) settings.refused(created.refused);
        return;
      }
      id = created.threadId;
      openChat(id, created.runsOn);
    }
    const sent = await sendPrompt(bridge, id, text, files.map((f) => f.id), { research: withResearch, secretOk });
    if (!sent.ok) return giveBack(sent.code, sent.budget, sent.cap);
    nameIt(text);
    const stored = sent.messageId;
    if (stored !== undefined) setStoredIds((now) => new Map(now).set(localId, stored));
  };

  // The message a failed run was about. A goal's own turns go again from the goal.
  const failedAt = state.runError ? state.messages.findLast((m) => m.role === 'user' && !m.steering) : undefined;
  const sendAgain =
    failedAt && canSendNow && editing === null && !failedAt.fromBot && botTurn(failedAt.text) === null
      ? () => {
          if (!withFiles.has(failedAt.id)) return void submit(failedAt.text);
          // Main lets go of a message's files once it is sent, so they have to be added again.
          setDraft((now) => (now.trim() === '' ? failedAt.text : now));
          attach.setNote(t('chatAttachGone'));
          boxRef.current?.focus();
        }
      : undefined;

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
    [bridge, dispatch],
  );

  const allowAlways = async (approvalId: string) => {
    if ((await decide(approvalId, 'approve', true)) === false) setNotSaved(approvalId);
  };

  const pickStarter = (text: string) => {
    setDraft(text);
    const box = boxRef.current;
    if (!box) return;
    box.focus();
    // Caret at the end, ready to add to the starter or send it.
    requestAnimationFrame(() => box.setSelectionRange(text.length, text.length));
  };

  // What a reply's visuals, links and rows may ask of this chat. The same object until the chat
  // changes, so text streaming in draws only its own block again.
  const inRoom = room !== undefined;
  const messageTools = useMemo((): MessageTools => {
    if (!bridge) return {};
    const id = state.threadId;
    return {
      ...(id !== null && !inRoom && { openFile: (path: string) => view({ threadId: id, path }) }),
      frame: async (html: string) => {
        try {
          const answer = (await bridge.invoke('viz.frame', { html })) as { ok?: unknown; data?: { url?: unknown } } | null;
          return answer?.ok === true && typeof answer.data?.url === 'string' ? answer.data.url : null;
        } catch {
          return null;
        }
      },
      ...(BOARDS_READY && {
        blocks: { mermaid: (code: string) => <DiagramBlock code={code} /> },
        keep: (tiles) => <KeepButton bridge={bridge} threadId={id} tiles={tiles} />,
      }),
      ...(id !== null && {
        ...(RESEARCH_READY && { cite: (numbers: readonly number[], written: string) => <SourceMark bridge={bridge} threadId={id} numbers={numbers} written={written} /> }),
        actions: (message) => (
          <>
            {RESEARCH_READY && <ReadAloudButton text={message.text} />}
            {CHAT_READY && !inRoom && <ReplyActions bridge={bridge} threadId={id} message={message} onOpenThread={onOpenThread} />}
          </>
        ),
        below: (message) => (
          <>
            {TEAMS_READY && <CompareReply bridge={bridge} threadId={id} message={message} />}
            {RESEARCH_READY && <PictureResult bridge={bridge} threadId={id} message={message} />}
            {RESEARCH_READY && <SourceList bridge={bridge} threadId={id} message={message} />}
          </>
        ),
      }),
    };
  }, [bridge, state.threadId, inRoom, view, onOpenThread]);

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

  const heading = thread?.title ?? chat.title ?? title ?? (threadId && threadId !== chat.createdId ? '' : t('chatNew'));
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
          ? `${toolWords(phase.name, 'doing')}…`
          : t(PHASE_COPY[phase.kind])
        : state.notice
          ? t(NOTICE_COPY[state.notice])
          : '';
  const startsGoal = goalShown && goalOn && editing === null;
  const sending = startsGoal
    ? { label: t('agentsGoalSend'), ready: draft.trim() !== '' && !job.busy && !goalStarting }
    : queueing
      ? { label: t('chatQueue'), ready: canQueue }
      : { label: t('chatSend'), ready: canSend };
  const talksTo = room?.name ?? bot?.name ?? speakerOf(chatBotId)?.name;
  const placeholder = home && !state.threadId ? t('composerJob') : talksTo ? fillTemplate(t('composerMessage'), { name: talksTo }) : t('composerPlain');

  // The question the bot waits on, docked to the message box: one at a time, oldest first.
  const asked = state.approvals.find((a) => a.status === 'pending' || a.status === 'sending');
  const asker = speakerOf(state.run?.botId ?? chatBotId);
  const askerColor = room ? asker?.avatar : avatar;
  const askerId = asker?.id ?? chatBotId;
  const askerMark = askerColor && (
    <span aria-hidden="true">
      <Planet color={askerColor} {...(askerId && { id: askerId })} size={46} state="waiting" label={t('botStateWaiting')} />
    </span>
  );
  const question = asked ? (
    <OfferedApprovalCard
      // A failed decision remounts the card: buttons live again. Focus goes back to Deny only
      // if the person has not moved on (#35 MINOR); a card shown again never takes it.
      key={`${asked.approvalId}-${asked.failures}`}
      bridge={bridge}
      approvalId={asked.approvalId}
      who={asker?.name ?? bot?.name}
      mark={askerMark}
      onAlwaysAllow={() => void allowAlways(asked.approvalId)}
      focus={asked.failures === 0 && !asked.restored ? 'take' : 'ifIdle'}
      tool={asked.tool}
      command={asked.summary}
      risk={riskClassFor(asked.tool)}
      busy={asked.status === 'sending'}
      onApprove={() => void decide(asked.approvalId, 'approve')}
      onDeny={() => void decide(asked.approvalId, 'deny')}
    />
  ) : (
    ((yesNo && <JobAsk key={`${plan?.id}-${yesNo.question}`} block={yesNo} state={job} mark={askerMark} onAnswered={() => boxRef.current?.focus()} />) ?? familyAsk)
  );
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
  /** To the message box from the panel, which goes where it covers the chat. */
  const backToBox = () => {
    if (panelCovers) panel?.close();
    requestAnimationFrame(() => boxRef.current?.focus());
  };
  const askChanges = () => {
    if (!planMode.on) planMode.setOn(true);
    setSlashNote(null);
    setChanging(draftId);
    backToBox();
  };
  const asksChanges = changing !== null && changing === draftId;
  /** Escape in the box takes "Ask for changes" back, and nothing else. */
  const unasked = (e: KeyboardEvent) => {
    if (!asksChanges || e.key !== 'Escape' || e.nativeEvent.isComposing) return false;
    e.preventDefault();
    e.stopPropagation();
    setChanging(null);
    return true;
  };
  const note = asksChanges ? t('chatPlanAskNote') : settings.note;
  const closeJobForm = () => {
    setJobForm(false);
    if (!plan && !panelView) panel?.leave('plan');
  };
  const onTab = (tab: WorkTab) => panel?.open === true && panel.tab === tab;
  const codeShown = panel ? onTab('changes') : codeOpen;
  const hideCode = () => (panel ? panel.close() : setCodeOpen(false));
  const planOpen = onTab('plan');
  const closeFile = () => {
    setViewing(null);
    panel?.leave('files');
  };
  // One header menu instead of a row of buttons; a chat without a git copy can start one here too.
  const menuItems: ChatMenuItem[] = [];
  if (state.threadId && !planMode.on && !(job.job && isJobActive(job.job))) {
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
  if (openGod && !room) menuItems.push({ id: 'god', label: t('godOpen'), run: openGod });
  // Agents (2026-12-19): how many helpers this chat's bot may start, and how many at once.
  if (bridge && state.threadId && !room) {
    menuItems.push({ id: 'helpers', label: t('agentsHelpersOpen'), open: helpersOpen, run: () => setHelpersOpen((o) => !o) });
  }
  if (saved) {
    const { percent } = roomLeft;
    menuItems.push({ id: 'room', label: percent === null ? t('chatRoom') : fillTemplate(t('chatRoomIn'), { percent: `${String(percent)}%` }), run: () => setRoomLeftOpen(true) });
  }
  if (threadId && onNewChat) menuItems.push({ id: 'new', label: t('chatNew'), run: onNewChat });
  menuItems.push(...actions.items.map(({ id, label, bad, run }, i) => ({ id, label, bad, run, apart: i === 0 })));

  return (
    <MessageToolsContext.Provider value={messageTools}>
    <section ref={chatHue} {...approvalScope} className="card chat" aria-labelledby={headingId} aria-busy={state.load === 'loading' || running}>
      {showHome && home ? (
        <h2 id={headingId} className="title chat-home-title">
          {home.title}
        </h2>
      ) : (
        <ChatHead
          headingId={headingId}
          title={
            renaming && thread ? (
              <RenameField
                bridge={bridge}
                chat={thread}
                onDone={(name) => {
                  setRenaming(false);
                  boxRef.current?.focus();
                  if (name !== null) onChanged?.();
                }}
              />
            ) : room && heading === t('chatNew') ? (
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
          bot={!room && avatar && chatBotId ? { id: chatBotId, name: speakerOf(chatBotId)?.name ?? bot?.name ?? '', avatar } : null}
          roomName={room ? room.name : null}
          standing={chatStanding(state, job.job, liveRun, Boolean(question) || draftId !== null || parked.length > 0)}
          run={panelView}
          helpers={job.job?.helpers.filter((h) => h.status === 'running').length ?? 0}
          menu={menuItems}
        />
      )}
      {versions && versions.length > 1 && state.threadId && onOpenThread && <Versions ids={versions} threadId={state.threadId} onOpen={onOpenThread} />}
      {actions.dialog}
      {roomLeftOpen && <RoomDialog room={roomLeft} onClose={() => setRoomLeftOpen(false)} />}
      {promptsOpen && (
        <SavedPrompts
          bridge={bridge}
          draft={draft}
          onUse={(text) => {
            const box = boxRef.current;
            if (box) typeIn(box, /\S$/.test(draft.slice(0, box.selectionStart)) ? ` ${text}` : text);
            setPromptsOpen(false);
          }}
          onClose={() => setPromptsOpen(false)}
        />
      )}
      {room && room.members.length > 0 && (
        <div className="chat-room">
          <RoomMembers members={room.members} leadId={room.leadId} ownerId={leadId} />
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

      {helpersOpen && bridge && state.threadId && !room && (
        <HelperLimits bridge={bridge} threadId={state.threadId} onClose={() => setHelpersOpen(false)} />
      )}
      {(plan || jobForm || planMode.plan || godReport || (activity && (state.threadId || panelView))) && (
        <WorkPanelSlot tab="plan" needsYou={askKey !== null || planMode.plan?.status === 'draft'}>
          {planMode.plan && state.threadId && <PlanCard bridge={bridge} threadId={state.threadId} mode={planMode} onAskChanges={askChanges} onEdit={() => setChanging(null)} onDropped={backToBox} />}
          <JobPanel
            state={job}
            formOpen={jobForm}
            onFormClose={closeJobForm}
            draft={draft}
            onOpenThread={onOpenThread}
            plan={planPays !== false}
            bot={avatar ? { color: avatar, id: chatBotId ?? undefined } : undefined}
          />
          {godReport && <GodReport bridge={bridge} sessionId={godReport} />}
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
      <BrowserPanel bridge={bridge} botId={room ? null : chatBotId} />
      {TEAMS_READY && state.threadId && !room && <TeamPanel bridge={bridge} threadId={state.threadId} onOpenThread={onOpenThread} />}
      {BOARDS_READY && state.threadId && <BoardTab bridge={bridge} threadId={state.threadId} onOpenBoard={onOpenBoard} />}
      {CHAT_READY && state.threadId && !room && (
        <SidePanel
          bridge={bridge}
          threadId={state.threadId}
          onAddToChat={(text) => {
            setDraft((now) => (now.trim() === '' ? text : `${now.trimEnd()}\n\n${text}`));
            backToBox();
          }}
          onEnd={backToBox}
        />
      )}

      {state.load === 'error' && <LoadError onRetry={chat.reload}>{t('chatLoadError')}</LoadError>}

      {state.load === 'loading' && <Skeleton variant="thread" />}

      {showHome && home?.body}
      {state.load === 'ready' && rows.length === 0 && !showHome && !plan && <ChatEmpty avatar={avatar ?? undefined} code={code.worktree !== null} onPick={pickStarter} />}
      {/* A goal just given, before its first turn is in the chat. */}
      {state.load === 'ready' && rows.length === 0 && plan && (
        <div className="chat-row chat-row--user">
          <Message role="user" text={plan.goal} />
        </div>
      )}

      <ChatLog
        ref={logRef}
        state={state}
        rows={rows}
        room={room !== undefined}
        speakerOf={speakerOf}
        details={chat.details}
        editableId={(m) => (canEdit ? editableId(m) : undefined)}
        onEdit={startEdit}
        clarifyStateOf={clarifyStateOf}
        onAnswer={answer}
        approval={(a) => (
          <ApprovalRecord tool={a.tool} command={a.summary} decision={a.status as ApprovalCardDecision} notSaved={notSaved === a.approvalId} />
        )}
        result={plan && <ResultCard bridge={bridge} job={plan} onSteps={panel ? () => panel.show('plan') : undefined} />}
        money={(m) => (room ? keyed(m.botId) : planPays === false)}
        numbersOf={numbersOf}
        onOlder={chat.loadOlder}
        onJump={() => boxRef.current?.focus()}
      />

      {/* A question docked below, the step in the reply or the reply itself says it better; this line is then only for a screen reader. */}
      <div className={question || phase?.kind === 'tool' || (!phase && state.notice === 'done' && state.load !== 'loading') ? 'sr-only' : 'run-line'} data-phase={phase?.kind ?? state.notice ?? undefined}>
        {(phase || state.load === 'loading') && (
          <WorkMark state={phase?.kind === 'waiting' ? 'waiting' : 'working'} className="run-line-mark" />
        )}
        <p role="status" className="run-line-text chat-notice">
          {status}
        </p>
      </div>

      <ChatNotes
        bridge={bridge}
        state={state}
        room={room !== undefined}
        nameOf={(id) => speakerOf(id)?.name ?? t('roomSpeakerGone')}
        onSignIn={onSignIn}
        onSendAgain={sendAgain}
        onRetry={canSend ? () => void submit() : undefined}
      />

      <div className="chat-dock">
      {panel && plan && isJobActive(plan) && (
        <GoalBar job={plan} asked={yesNo !== null} open={planOpen} onToggle={() => (planOpen ? panel.close() : panel.show('plan'))} />
      )}
      {panel && draftId !== null && <PlanLine open={planOpen} onToggle={() => (planOpen ? panel.close() : panel.show('plan'))} />}
      {question}
      <NeverNote threadId={state.threadId} covered={Boolean(question)} onDone={() => boxRef.current?.focus()} />
      <Composer
        value={draft}
        onChange={(text, caret) => {
          setDraft(text);
          setSlashNote(null);
          setChanging(null);
          mentions.sync(text, caret);
          at.sync(text, caret);
          warmOnTyping();
        }}
        onSubmit={() => void submit()}
        send={sending}
        placeholder={placeholder}
        boxRef={boxRef}
        boxProps={{ ...mentions.boxProps, ...at.boxProps, ...slashMenu.boxProps }}
        // With a question docked above and nothing written here, Ctrl+Enter answers it (the card hears it).
        onKey={(e) =>
          (Boolean(question) && draft.trim() === '' && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) ||
          slashMenu.onKeyDown(e) ||
          mentions.onKeyDown(e) ||
          at.onKeyDown(e) ||
          paste.onKeyDown(e) ||
          unasked(e) ||
          (CHAT_READY && editing === null && recall(e))
        }
        onCaret={(text, caret) => {
          mentions.sync(text, caret);
          at.sync(text, caret);
        }}
        plus={{ sections: plus.sections, onOpen: plus.onOpen }}
        goal={goalShown ? { on: goalOn, onChange: setGoalOn, disabled: job.busy || goalStarting } : undefined}
        ask={!room && <AskPick mode={settings.mode} forBot={botChat} god={godOn} onPick={settings.pickMode} />}
        chips={
          <>
            {TEAMS_READY && !room && <TeamChip bridge={bridge} threadId={state.threadId} botId={chatBotId} team={chatTeam} />}
            {CHAT_READY && !room && <PlanButton mode={planMode} />}
            {RESEARCH_READY && <ResearchChip on={research} onChange={setResearch} />}
            <RoomChip room={roomLeft} onOpen={() => setRoomLeftOpen(true)} />
          </>
        }
        model={
          !room &&
          (inTeam ? (
            <TeamModel onOpen={() => chatTeam.setPicking(true)} />
          ) : (
            <ModelPick ref={modelRef} bridge={bridge} botId={botChat ? (chatBotId ?? '') : null} choice={settings.choice} costs={engineUsage} onPick={settings.pickModel} />
          ))
        }
        mic={{
          bridge,
          onText: (heard) => {
            setDraft((now) => withTranscript(now, heard));
            boxRef.current?.focus();
          },
        }}
        beside={
          <>
            {queueing && !state.approvals.some((a) => a.status === 'pending') && (
              // P7-B1: beside Queue while a bot works. Hidden while a card waits: a note can't reach the run then.
              <button type="button" className="chip" aria-disabled={!canQueue} title={t('chatSteerHelp')} onClick={() => void queue.steer()}>
                {t('chatSteer')}
              </button>
            )}
            {onStop && running && state.threadId !== null && (
              <button
                type="button"
                className="btn btn-icon chat-stop"
                aria-label={t(stopping ? 'runPanelStopping' : 'runPanelStop')}
                title={t(stopping ? 'runPanelStopping' : 'runPanelStop')}
                aria-disabled={stopping}
                onClick={() => {
                  boxRef.current?.focus();
                  if (stopping || state.threadId === null) return;
                  setStopFor(runKey);
                  onStop(state.threadId);
                }}
              >
                <LineIcon name="stop" />
              </button>
            )}
          </>
        }
        hint={
          room &&
          leadId && (
            // P2-F2: where an untagged message goes, before it goes there.
            <span className="room-hint">
              <LineIcon name="crown" size={16} />
              <span>
                <BotTitle template={t('roomComposerHint')} name={speakerOf(leadId)?.name ?? ''} />
              </span>
            </span>
          )
        }
        onFiles={bridge && editing === null ? (data) => void attach.addData(data) : undefined}
        onLongText={extras && canAttach ? paste.onLongText : undefined}
        over={
          <>
            {mentions.list}
            {at.list}
            {skillsOpen && bridge && (
              <SkillsPopup
                bridge={bridge}
                botId={chatBotId}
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
          </>
        }
      >
        {editing && (
          // P7-B1: what Send does now, and the way back.
          <div className="chat-editing" role="status">
            <p className="muted small">{t('chatEditing')}</p>
            <button type="button" className="btn" onClick={cancelEdit}>
              {t('chatEditCancel')}
            </button>
          </div>
        )}
        {!room && bridge && <WaitingList bridge={bridge} waiting={state.waiting} running={running} held={!running && state.notice !== 'done'} queue={queue} />}
        {GOD_READY && (
          <PastedKeyNotice
            bridge={bridge}
            draft={draft}
            setDraft={setDraft}
            refused={heldForKey}
            onSendAsIs={() => void (queue.held === 'steer' && canQueue ? queue.steer(true) : submit(undefined, true))}
          />
        )}
        <AttachTray attach={attach} onOpen={(f) => view({ attachmentId: f.id })} />
        {paste.note}
        {slashOpen && (
          <ModelSlash bridge={bridge} botId={botChat ? (chatBotId ?? '') : null} choice={settings.choice} costs={engineUsage} onPick={(next) => void settings.typedModel(next, draft)} />
        )}
        <PlanRefused mode={planMode} bot={botChat} onPickModel={inTeam ? undefined : () => modelRef.current?.open()} />
        {note && (
          <p className="muted small chat-slash-note" role="status">
            {note}
          </p>
        )}
        {goalShown && goalOn && editing === null && (
          <p className="muted small chat-goal-note" role="status">
            {t('agentsGoalModeOn')}
          </p>
        )}
      </Composer>
      </div>
      {showHome && home?.below}
      <FilesTab bridge={bridge} threadId={state.threadId} request={viewing} onOpen={setViewing} onClose={closeFile} onFullView={onFullView} />
    </section>
    </MessageToolsContext.Provider>
  );
}
