import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { ROOM_CAP_MAX_USD, ROOM_NAME_MAX, type BotSummary, type MajarraBridge, type RoomSummary } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { SHORTCUTS } from '../keymap/keymap';
import { Keys } from '../palette/CommandPalette';
import { PixelIcon, Planet, Starfield, Suhail, useReducedMotion } from '../sprites';
import { SuhailNote } from '../states/SuhailNote';
import { BotTitle } from '../bots/BotTitle';
import { parseBudget } from '../bots/draft';
import { createRoom, deleteRoom, updateRoom } from './api';
import { RoomSky, SkyLink } from './RoomSky';

/** C0/C1 controls and bidi embedding, override and isolate marks, as main refuses them (room.ts). */
// eslint-disable-next-line no-control-regex
const UNSAFE_NAME_CHARS = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/;

const TABBABLE = 'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), [tabindex]';

export interface RoomDraft {
  name: string;
  /** In room order: the order they were picked in. */
  memberIds: readonly string[];
  leadId: string | null;
  /** No daily cap: capDaily null (P2-B7). */
  noCap: boolean;
  /** The cap as typed; Arabic-Indic digits are fine. */
  cap: string;
}

export type RoomProblem = 'nameBlank' | 'nameUnsafe' | 'noMembers' | 'capInvalid';

const PROBLEM_TEXT: Readonly<Record<RoomProblem, MessageKey>> = {
  nameBlank: 'roomNameBlank',
  nameUnsafe: 'roomNameUnsafe',
  noMembers: 'roomNoMembers',
  capInvalid: 'roomCapInvalid',
};

/** The draft's daily cap: null for no cap, undefined when the typed amount is not 0 to 1000. */
export function capOf(draft: RoomDraft): number | null | undefined {
  if (draft.noCap) return null;
  const n = parseBudget(draft.cap);
  return n !== null && n <= ROOM_CAP_MAX_USD ? n : undefined;
}

/** The draft for a stored room, or a new one (no cap). */
export function roomDraftFor(room: RoomSummary | null, live: ReadonlySet<string>): RoomDraft {
  if (!room) return { name: '', memberIds: [], leadId: null, noCap: true, cap: '' };
  return {
    name: room.name,
    memberIds: room.memberIds.filter((id) => live.has(id)),
    leadId: room.leadBotId,
    noCap: room.capDaily === null,
    cap: room.capDaily === null ? '' : String(room.capDaily),
  };
}

/** What stops a save, by field; checked before any call so main never sees a broken room. */
export function roomProblems(draft: RoomDraft): { name?: RoomProblem; members?: RoomProblem; cap?: RoomProblem } {
  const name = draft.name.trim();
  return {
    ...(name === '' ? { name: 'nameBlank' as const } : UNSAFE_NAME_CHARS.test(name) ? { name: 'nameUnsafe' as const } : {}),
    ...(draft.memberIds.length === 0 ? { members: 'noMembers' as const } : {}),
    ...(capOf(draft) === undefined ? { cap: 'capInvalid' as const } : {}),
  };
}

/** Pick or drop a member; a lead that leaves hands over to the first member left (as main does). */
export function toggleMember(draft: RoomDraft, botId: string): RoomDraft {
  const memberIds = draft.memberIds.includes(botId)
    ? draft.memberIds.filter((id) => id !== botId)
    : [...draft.memberIds, botId];
  const leadId = draft.leadId !== null && memberIds.includes(draft.leadId) ? draft.leadId : (memberIds[0] ?? null);
  return { ...draft, memberIds, leadId };
}

/** room.update fields that changed, or null when nothing did. */
export function roomPatch(
  room: RoomSummary,
  draft: RoomDraft,
): { name?: string; memberIds?: string[]; leadBotId?: string; capDaily?: number | null } | null {
  const patch: { name?: string; memberIds?: string[]; leadBotId?: string; capDaily?: number | null } = {};
  const name = draft.name.trim();
  if (name !== room.name) patch.name = name;
  if (draft.memberIds.join('\n') !== room.memberIds.join('\n')) patch.memberIds = [...draft.memberIds];
  if (draft.leadId !== null && draft.leadId !== room.leadBotId) patch.leadBotId = draft.leadId;
  const cap = capOf(draft);
  if (cap !== undefined && cap !== room.capDaily) patch.capDaily = cap;
  return Object.keys(patch).length > 0 ? patch : null;
}

export type RoomEditorDone =
  | { kind: 'created'; room: RoomSummary }
  | { kind: 'saved'; room: RoomSummary }
  | { kind: 'deleted'; room: RoomSummary; archived: boolean }
  /** The room was deleted elsewhere: the owner re-reads the list. */
  | { kind: 'gone' };

interface RoomEditorProps {
  bridge: MajarraBridge;
  /** null: a new room. */
  room: RoomSummary | null;
  /** Live bots: the planets a room can gather. */
  bots: readonly BotSummary[];
  onDone: (done: RoomEditorDone) => void;
  onClose: () => void;
  /** Edit mode: start a new chat in this room (the sheet closes first). */
  onNewChat?: (room: RoomSummary) => void;
}

/**
 * Room editor (P2-F2): draw a constellation from your planets. The bot editor's sheet (memory
 * panel's modal from the inline-start side) with the room's constellation on top: the picked
 * planets joined by dotted lines, the lead under a gold crown. Name, members (multi-select),
 * lead (one of the members), delete (a room with chats is archived: they keep working).
 */
export function RoomEditor({ bridge, room, bots, onDone, onClose, onNewChat }: RoomEditorProps) {
  const t = useT();
  const still = useReducedMotion();
  const ids = {
    title: useId(),
    name: useId(),
    nameHint: useId(),
    nameCount: useId(),
    nameError: useId(),
    members: useId(),
    membersHint: useId(),
    membersError: useId(),
    lead: useId(),
    leadHint: useId(),
    cap: useId(),
    capHint: useId(),
    capError: useId(),
    confirm: useId(),
    sky: useId(),
  };
  const sheet = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const focusNext = useRef<string | null>(null);

  const live = new Set(bots.map((b) => b.id));
  const [draft, setDraft] = useState<RoomDraft>(() => roomDraftFor(room, live));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<MessageKey | null>(null);
  const [confirming, setConfirming] = useState(false);

  const creating = room === null;
  const problems = roomProblems(draft);
  const nameError = tried && problems.name ? t(PROBLEM_TEXT[problems.name]) : null;
  const membersError = tried && problems.members ? t(PROBLEM_TEXT[problems.members]) : null;
  const capError = tried && problems.cap ? t(PROBLEM_TEXT[problems.cap]) : null;
  const members = draft.memberIds.flatMap((id) => bots.filter((b) => b.id === id));
  const lead = members.find((m) => m.id === draft.leadId) ?? null;

  useLayoutEffect(() => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    focusNext.current = 'name';
  }, []);

  useEffect(() => {
    const key = focusNext.current;
    if (!key) return;
    const target = sheet.current?.querySelector<HTMLElement>(`[data-focus="${CSS.escape(key)}"]`);
    if (!target) return;
    focusNext.current = null;
    target.focus();
  });

  const change = (next: (d: RoomDraft) => RoomDraft) => {
    setDraft(next);
    setNote(null);
  };

  const close = (openerGone = false) => {
    const back =
      !openerGone && opener.current?.isConnected ? opener.current : document.querySelector<HTMLElement>('[data-room-add]');
    back?.focus();
    onClose();
  };
  const finish = (done: RoomEditorDone) => {
    const gone = done.kind === 'deleted' || done.kind === 'gone';
    close(gone && opener.current?.closest('.room') !== null);
    onDone(done);
  };

  const failed = (code: string) => {
    if (code === 'NOT_FOUND') return finish({ kind: 'gone' });
    setNote(code === 'ROOM_LEAD_NOT_MEMBER' ? 'roomLeadNotMember' : 'roomSaveError');
  };

  const save = async () => {
    if (busy) return;
    setTried(true);
    setNote(null);
    if (problems.name || problems.members || problems.cap) {
      focusNext.current = problems.name ? 'name' : problems.members ? `member:${bots[0]?.id ?? ''}` : 'cap';
      setDraft((d) => ({ ...d }));
      return;
    }
    const leadBotId = draft.leadId ?? undefined;
    const capDaily = capOf(draft) ?? null;
    if (room) {
      const patch = roomPatch(room, draft);
      if (!patch) return close();
      setBusy(true);
      const result = await updateRoom(bridge, { roomId: room.id, ...patch });
      setBusy(false);
      return result.ok ? finish({ kind: 'saved', room: result.value }) : failed(result.code);
    }
    setBusy(true);
    const result = await createRoom(bridge, {
      name: draft.name.trim(),
      memberIds: [...draft.memberIds],
      ...(leadBotId !== undefined && { leadBotId }),
      ...(capDaily !== null && { capDaily }),
    });
    setBusy(false);
    return result.ok ? finish({ kind: 'created', room: result.value }) : failed(result.code);
  };

  const remove = async () => {
    if (!room || busy) return;
    setBusy(true);
    const result = await deleteRoom(bridge, room.id);
    setBusy(false);
    if (result.ok) return finish({ kind: 'deleted', room, archived: result.value.archived });
    if (result.code === 'NOT_FOUND') return finish({ kind: 'gone' });
    setConfirming(false);
    setNote('roomDeleteError');
    focusNext.current = 'delete';
  };

  const onSheetKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (confirming) {
        setConfirming(false);
        focusNext.current = 'delete';
      } else close();
    } else if (e.key === 'Tab') {
      const stops = Array.from(sheet.current?.querySelectorAll<HTMLElement>(TABBABLE) ?? []).filter((el) => el.tabIndex >= 0);
      const first = stops[0];
      const last = stops.at(-1);
      if (!first || !last) return;
      if (e.shiftKey && (document.activeElement === first || !sheet.current?.contains(document.activeElement))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  const shownName = draft.name.trim();
  const describe = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ') || undefined;
  const skyWords =
    members.length === 0
      ? t('roomSkyEmpty')
      : fillTemplate(t('roomSkyLabel'), { count: String(members.length), lead: lead?.name ?? '' });

  return createPortal(
    <div className="memory-layer bot-layer room-layer">
      <div className="memory-backdrop" data-testid="room-backdrop" onClick={() => close()} />
      <div
        ref={sheet}
        role="dialog"
        aria-modal="true"
        aria-labelledby={ids.title}
        className="memory-sheet bot-sheet room-sheet"
        data-motion={still ? 'still' : 'step'}
        onKeyDown={onSheetKey}
      >
        <header className="memory-head">
          <Suhail scale={3} className="memory-suhail" />
          <h2 id={ids.title} className="memory-title">
            {creating ? t('roomEditorNew') : <BotTitle template={t('roomEditorEdit')} name={room.name} />}
          </h2>
          <button
            type="button"
            className="btn btn-ghost btn-small memory-close"
            aria-keyshortcuts={SHORTCUTS.cancelRun.aria}
            onClick={() => close()}
          >
            {t('memoryClose')}
            <span aria-hidden="true">
              <Keys keys={SHORTCUTS.cancelRun.keys} />
            </span>
          </button>
        </header>

        <form
          className="bot-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="bot-body">
            {/* The constellation being drawn: the one picture that changes as you pick. */}
            <div className="room-hero" data-empty={members.length === 0 || undefined}>
              <Starfield scale={2} className="bot-hero-stars" />
              {members.length === 0 ? (
                <span className="room-hero-empty" aria-hidden="true">
                  <span className="room-hero-dot" />
                  <SkyLink rise="flat" />
                  <span className="room-hero-dot" />
                </span>
              ) : (
                <RoomSky members={members} leadId={draft.leadId} size="hero" className="room-hero-sky" />
              )}
              <span className="room-hero-name" dir="auto" aria-hidden="true" data-empty={shownName === '' || undefined}>
                {shownName === '' ? t('roomPreviewUnnamed') : shownName}
              </span>
            </div>
            <p id={ids.sky} className="bot-count">
              {skyWords}
            </p>

            {bots.length === 0 && (
              <SuhailNote tone="notice">
                <p className="suhail-note-text">{t('roomNeedsBots')}</p>
              </SuhailNote>
            )}

            <div className="bot-field">
              <label htmlFor={ids.name} className="field-label">
                {t('roomNameLabel')}
              </label>
              <input
                id={ids.name}
                className="bot-input bot-input--name"
                dir="auto"
                autoComplete="off"
                spellCheck={false}
                maxLength={ROOM_NAME_MAX}
                value={draft.name}
                data-focus="name"
                aria-invalid={nameError !== null || undefined}
                aria-describedby={describe(nameError !== null && ids.nameError, ids.nameHint, ids.nameCount)}
                onChange={(e) => change((d) => ({ ...d, name: e.target.value }))}
              />
              {nameError !== null && (
                <p id={ids.nameError} className="field-error">
                  {nameError}
                </p>
              )}
              <div className="bot-field-row">
                <p id={ids.nameHint} className="field-hint">
                  {t('roomNameHint')}
                </p>
                <span id={ids.nameCount} className="field-count num-small" dir="ltr">
                  {fillTemplate(t('fieldCount'), { count: String(draft.name.length), max: String(ROOM_NAME_MAX) })}
                </span>
              </div>
            </div>

            <fieldset
              className="bot-field bot-choices"
              aria-describedby={describe(membersError !== null && ids.membersError, ids.membersHint)}
            >
              <legend className="field-label">{t('roomMembersLabel')}</legend>
              <p id={ids.membersHint} className="field-hint">
                {t('roomMembersHint')}
              </p>
              <div className="member-picker">
                {bots.map((bot) => {
                  const picked = draft.memberIds.includes(bot.id);
                  return (
                    <label key={bot.id} className="member-choice" data-picked={picked || undefined}>
                      <input
                        type="checkbox"
                        checked={picked}
                        data-focus={`member:${bot.id}`}
                        aria-invalid={membersError !== null || undefined}
                        onChange={() => change((d) => toggleMember(d, bot.id))}
                      />
                      <Planet color={bot.avatar} scale={2} reducedMotion />
                      <span className="member-choice-name" dir="auto">
                        {bot.name}
                      </span>
                    </label>
                  );
                })}
              </div>
              {membersError !== null && (
                <p id={ids.membersError} className="field-error">
                  {membersError}
                </p>
              )}
            </fieldset>

            <fieldset className="bot-field bot-choices" aria-describedby={ids.leadHint}>
              <legend className="field-label">{t('roomLeadLabel')}</legend>
              <p id={ids.leadHint} className="field-hint">
                {members.length === 0 ? t('roomLeadNeedsMembers') : t('roomLeadHint')}
              </p>
              {members.length > 0 && (
                <div className="chip-row">
                  {members.map((m) => (
                    <label key={m.id} className="chip lead-choice">
                      <input
                        type="radio"
                        name={`${ids.title}-lead`}
                        checked={draft.leadId === m.id}
                        onChange={() => change((d) => ({ ...d, leadId: m.id }))}
                      />
                      <span className="lead-choice-crown" aria-hidden="true">
                        <PixelIcon name="crown" scale={2} />
                      </span>
                      <span dir="auto">{m.name}</span>
                    </label>
                  ))}
                </div>
              )}
            </fieldset>

            {/* P2-B7: the room's own daily cap, the same control as a bot's daily budget. */}
            <fieldset className="bot-field bot-choices">
              <legend className="field-label">{t('roomCapLabel')}</legend>
              <div className="chip-row">
                <label className="chip">
                  <input
                    type="radio"
                    name={`${ids.title}-cap`}
                    checked={draft.noCap}
                    onChange={() => change((d) => ({ ...d, noCap: true }))}
                  />
                  <span>{t('botBudgetNoCap')}</span>
                </label>
                <label className="chip">
                  <input
                    type="radio"
                    name={`${ids.title}-cap`}
                    checked={!draft.noCap}
                    onChange={() => {
                      change((d) => ({ ...d, noCap: false }));
                      focusNext.current = 'cap';
                    }}
                  />
                  <span>{t('botBudgetCap')}</span>
                </label>
              </div>
              {!draft.noCap && (
                <div className="bot-subfield bot-budget">
                  <label htmlFor={ids.cap} className="field-label">
                    {t('botBudgetAmount')}
                  </label>
                  <div className="bot-budget-row" dir="ltr">
                    <span className="bot-budget-unit" aria-hidden="true">
                      $
                    </span>
                    <input
                      id={ids.cap}
                      className="bot-input bot-input--money num-small"
                      inputMode="decimal"
                      autoComplete="off"
                      value={draft.cap}
                      data-focus="cap"
                      aria-invalid={capError !== null || undefined}
                      aria-describedby={describe(capError !== null && ids.capError, ids.capHint)}
                      onChange={(e) => change((d) => ({ ...d, cap: e.target.value }))}
                    />
                  </div>
                  <p id={ids.capHint} className="field-hint">
                    {t('roomCapHint')}
                  </p>
                  {capError !== null && (
                    <p id={ids.capError} className="field-error">
                      {capError}
                    </p>
                  )}
                </div>
              )}
            </fieldset>

            {note && (
              <SuhailNote>
                <p className="suhail-note-text">{t(note)}</p>
              </SuhailNote>
            )}
          </div>

          <footer className="memory-foot bot-foot">
            {confirming && room ? (
              <div className="fact-forget bot-confirm" role="group" aria-labelledby={ids.confirm}>
                <p id={ids.confirm} className="fact-forget-title">
                  <BotTitle template={t('roomDeleteTitle')} name={room.name} />
                </p>
                <p className="fact-forget-body">{t('roomDeleteBody')}</p>
                <div className="fact-actions">
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    data-focus="keep"
                    onClick={() => {
                      setConfirming(false);
                      focusNext.current = 'delete';
                    }}
                  >
                    {t('roomDeleteKeep')}
                  </button>
                  <button type="button" className="btn btn-ember btn-small" aria-disabled={busy || undefined} onClick={() => void remove()}>
                    {t('roomDeleteConfirm')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="bot-actions">
                <button type="submit" className="btn btn-primary" aria-disabled={busy || bots.length === 0 || undefined}>
                  {creating ? t('roomCreate') : t('botSave')}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => close()}>
                  {t('botCancel')}
                </button>
                {room && (
                  <span className="bot-actions-more">
                    {onNewChat && room.memberIds.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-small"
                        onClick={() => {
                          onClose();
                          onNewChat(room);
                        }}
                      >
                        <BotTitle template={t('roomChatIn')} name={room.name} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-ghost btn-small bot-delete"
                      data-focus="delete"
                      onClick={() => {
                        setNote(null);
                        setConfirming(true);
                        focusNext.current = 'keep';
                      }}
                    >
                      {t('roomDelete')}
                    </button>
                  </span>
                )}
              </div>
            )}
          </footer>
        </form>
      </div>
    </div>,
    document.body,
  );
}
