import { useId, useState } from 'react';
import { ROOM_CAP_MAX_USD, ROOM_NAME_MAX, type BotSummary, type MajarraBridge, type RoomSummary } from '../bridge';
import { AddBotButton } from '../bots/AddBotButton';
import { BotTitle } from '../bots/BotTitle';
import { botSpendsMoney, parseBudget, usesOpenCode } from '../bots/draft';
import { CapField, capWords, describe, EditorConfirm, KeptCap, NameField } from '../bots/editorFields';
import { EditorPart, EditorSheet, useSheetFocus } from '../bots/EditorSheet';
import { fillTemplate } from '../galaxy/model';
import { HELD } from '../godmode/HeldKey';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { Planet } from '../planets/Planet';
import { EmptyNote } from '../states/Blocks';
import { SuhailNote } from '../states/SuhailNote';
import { createRoom, deleteRoom, updateRoom } from './api';

/** C0/C1 controls and bidi embedding, override and isolate marks, as main refuses them (room.ts). */
// eslint-disable-next-line no-control-regex
const UNSAFE_NAME_CHARS = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/;

export interface RoomDraft {
  name: string;
  /** In room order: the order they were picked in. */
  memberIds: readonly string[];
  leadId: string | null;
  /** No daily cap: capDaily null (P2-B7). */
  noCap: boolean;
  /** The cap as typed. */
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

/** A half-typed cap is dropped where no money is spent: nothing on the page could fix it. */
export const settleRoomCap = (d: RoomDraft, money: boolean): RoomDraft => (!money && capOf(d) === undefined ? { ...d, noCap: true, cap: '' } : d);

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
  /** Live bots: the ones a room can hold. */
  bots: readonly BotSummary[];
  onDone: (done: RoomEditorDone) => void;
  onClose: () => void;
  /** With no bots at all: the way to the first one (the page closes first). */
  onAddBot?: () => void;
  /** Edit mode: start a new chat in this room (the page closes first). */
  onNewChat?: (room: RoomSummary) => void;
}

/**
 * Room editor (P2-F2), on the page the bot editor uses. Its members stand in a row at the top, in
 * the order they were picked, the lead under a crown: pressing one there makes it the lead. Below:
 * the name, who is in the room, and a daily cap when a member runs on a key. Deleting a room with
 * chats archives it: they keep working.
 */
export function RoomEditor({ bridge, room, bots, onDone, onClose, onAddBot, onNewChat }: RoomEditorProps) {
  const t = useT();
  const id = useId();
  const { sheet, opener, focusOn, giveBack } = useSheetFocus('name', '[data-room-add]');

  const live = new Set(bots.map((b) => b.id));
  const [draft, setDraft] = useState<RoomDraft>(() => roomDraftFor(room, live));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<MessageKey | null>(null);
  const [confirming, setConfirming] = useState(false);

  const creating = room === null;
  const members = draft.memberIds.flatMap((m) => bots.filter((b) => b.id === m));
  const lead = members.find((m) => m.id === draft.leadId) ?? null;
  const money = members.some(botSpendsMoney);
  const problems = roomProblems(settleRoomCap(draft, money));
  const say = (problem: RoomProblem | undefined) => (tried && problem ? t(PROBLEM_TEXT[problem]) : null);
  const membersError = say(problems.members);

  const change = (next: (d: RoomDraft) => RoomDraft) => {
    setDraft(next);
    setNote(null);
  };
  const close = (openerGone = false) => {
    giveBack(openerGone);
    onClose();
  };
  const finish = (done: RoomEditorDone) => {
    // A deleted room's row leaves the list with it.
    const gone = done.kind === 'deleted' || done.kind === 'gone';
    close(gone && opener.current?.closest('.room, .side-item') != null);
    onDone(done);
  };
  const failed = (code: string) => {
    if (code === 'NOT_FOUND') return finish({ kind: 'gone' });
    setNote(code === 'ROOM_LEAD_NOT_MEMBER' ? 'roomLeadNotMember' : code === HELD ? 'keyOutToSave' : 'roomSaveError');
  };

  const save = async () => {
    if (busy || bots.length === 0) return;
    setTried(true);
    setNote(null);
    if (problems.name || problems.members || problems.cap) {
      focusOn(problems.name ? 'name' : problems.members ? `member:${bots[0]?.id ?? ''}` : 'budget');
      return;
    }
    const ready = settleRoomCap(draft, money);
    const capDaily = capOf(ready) ?? null;
    if (room) {
      const patch = roomPatch(room, ready);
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
      ...(draft.leadId !== null && { leadBotId: draft.leadId }),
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
    focusOn('delete');
  };
  const keepIt = () => {
    setConfirming(false);
    focusOn('delete');
  };

  return (
    <EditorSheet
      sheet={sheet}
      titleId={`${id}-title`}
      title={creating ? t('roomEditorNew') : <BotTitle template={t('roomEditorEdit')} name={room.name} />}
      veilId="room-backdrop"
      color={lead?.avatar ?? null}
      onSave={() => void save()}
      onClose={() => close()}
      onBack={() => {
        if (!confirming) return false;
        keepIt();
        return true;
      }}
      foot={
        confirming && room ? (
          <EditorConfirm
            title={<BotTitle template={t('roomDeleteTitle')} name={room.name} />}
            body={t('roomDeleteBody')}
            keep={t('roomDeleteKeep')}
            confirm={t('roomDeleteConfirm')}
            busy={busy}
            onKeep={keepIt}
            onConfirm={() => void remove()}
          />
        ) : (
          <>
            {note && (
              <SuhailNote>
                <p className="suhail-note-text">{t(note)}</p>
              </SuhailNote>
            )}
            <div className="editor-actions">
              <button type="submit" className="btn btn-primary" aria-disabled={busy || bots.length === 0 || undefined}>
                {creating ? t('roomCreate') : t('botSave')}
              </button>
              <button type="button" className="btn btn-quiet" onClick={() => close()}>
                {t('botCancel')}
              </button>
            </div>
          </>
        )
      }
    >
      <div className="room-top">
        {members.length === 0 ? (
          <div className="room-line" aria-hidden="true">
            <span className="room-seat" />
            <span className="room-seat" />
            <span className="room-seat" />
          </div>
        ) : (
          <fieldset className="room-line" aria-describedby={`${id}-lead`}>
            <legend className="sr-only">{t('roomLeadLabel')}</legend>
            {members.map((m) => (
              <label key={m.id} className="room-member">
                <input type="radio" name={id} checked={draft.leadId === m.id} onChange={() => change((d) => ({ ...d, leadId: m.id }))} />
                <span className="room-member-crown" aria-hidden="true">
                  <LineIcon name="crown" />
                </span>
                <Planet color={m.avatar} size={104} />
                <span className="room-member-name" dir="auto">
                  {m.name}
                </span>
              </label>
            ))}
          </fieldset>
        )}
        <p className="room-says">
          {members.length === 0 ? t('roomSkyEmpty') : fillTemplate(t('roomSkyLabel'), { count: String(members.length), lead: lead?.name ?? '' })}
        </p>
        {members.length > 0 && (
          <p id={`${id}-lead`} className="field-hint">
            {t('roomLeadHint')}
          </p>
        )}
      </div>

      <NameField
        label={t('roomNameLabel')}
        placeholder={t('roomNamePlaceholder')}
        value={draft.name}
        max={ROOM_NAME_MAX}
        error={say(problems.name)}
        onChange={(name) => change((d) => ({ ...d, name }))}
      />

      <EditorPart id={`${id}-members`} title={t('roomMembersLabel')}>
        {bots.length === 0 ? (
          <EmptyNote
            icon="person"
            action={
              onAddBot && (
                <AddBotButton
                  onPress={() => {
                    onClose();
                    onAddBot();
                  }}
                />
              )
            }
          >
            {t('roomNeedsBots')}
          </EmptyNote>
        ) : (
          <div
            role="group"
            aria-labelledby={`${id}-members`}
            aria-describedby={describe(membersError !== null && `${id}-members-error`, `${id}-members-hint`)}
            className="field-group"
          >
            {/* A group's error stands at its top, where the focus lands. */}
            {membersError !== null && (
              <p id={`${id}-members-error`} className="field-error">
                {membersError}
              </p>
            )}
            <p id={`${id}-members-hint`} className="field-hint">
              {t('roomMembersHint')}
            </p>
            <div className="choice-rows">
              {bots.map((bot) => (
                <label key={bot.id} className="choice-row room-bot">
                  <input
                    type="checkbox"
                    checked={draft.memberIds.includes(bot.id)}
                    data-focus={`member:${bot.id}`}
                    aria-labelledby={`${id}-${bot.id}`}
                    aria-describedby={bot.description ? `${id}-${bot.id}-about` : undefined}
                    aria-invalid={membersError !== null || undefined}
                    onChange={() => change((d) => toggleMember(d, bot.id))}
                  />
                  <Planet color={bot.avatar} size={36} />
                  <span className="choice-row-text">
                    <span id={`${id}-${bot.id}`} className="choice-row-label" dir="auto">
                      {bot.name}
                    </span>
                    {bot.description && (
                      <span id={`${id}-${bot.id}-about`} className="choice-row-hint" dir="auto">
                        {bot.description}
                      </span>
                    )}
                  </span>
                </label>
              ))}
            </div>
          </div>
        )}
      </EditorPart>

      {/* P2-B7: the room's own daily cap. A room whose bots all run on plans has none to set. */}
      {(money || !draft.noCap || members.some(usesOpenCode)) && (
        <EditorPart id={`${id}-money`} title={t('botBudgetLabel')}>
          {members.some(usesOpenCode) && <p className="field-hint">{t('openCodeSpending')}</p>}
          {money ? (
            <CapField
              legend={t('roomCapLabel')}
              hint={t('roomCapHint')}
              amountHint={t('botBudgetHint')}
              noCap={draft.noCap}
              amount={draft.cap}
              error={say(problems.cap)}
              onNoCap={() => change((d) => ({ ...d, noCap: true }))}
              onCap={() => {
                change((d) => ({ ...d, noCap: false }));
                focusOn('budget');
              }}
              onAmount={(cap) => change((d) => ({ ...d, cap }))}
            />
          ) : (
            !draft.noCap && (
              <KeptCap
                text={fillTemplate(t('roomCapKept'), { amount: capWords(draft.cap) })}
                onRemove={() => {
                  change((d) => ({ ...d, noCap: true, cap: '' }));
                  focusOn('name');
                }}
              />
            )
          )}
        </EditorPart>
      )}

      {room && (
        <EditorPart id={`${id}-this`} title={t('roomGroupThis')}>
          <div className="editor-actions">
            {onNewChat && room.memberIds.length > 0 && (
              <button
                type="button"
                className="btn btn-small"
                onClick={() => {
                  onClose();
                  onNewChat(room);
                }}
              >
                <span>
                  <BotTitle template={t('roomChatIn')} name={room.name} />
                </span>
              </button>
            )}
            <button
              type="button"
              className="btn btn-bad btn-small"
              data-focus="delete"
              onClick={() => {
                setNote(null);
                setConfirming(true);
                focusOn('keep');
              }}
            >
              {t('roomDelete')}
            </button>
          </div>
        </EditorPart>
      )}
    </EditorSheet>
  );
}
