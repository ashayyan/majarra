import { useT } from '../i18n';
import type { MajarraBridge } from '../bridge';
import { AccountSwitchNotice } from '../accounts/AccountSwitchNotice';
import { fillTemplate, formatUsd } from '../galaxy/model';
import { SuhailNote } from '../states/SuhailNote';
import type { ChatState } from './chatState';
import { RUN_ERROR_COPY } from './runErrorCopy';
import { useCapRoomName } from './useChatRun';
import { GOD_READY } from '../godmode/ready';

/** Why the chat stands still, over the composer: a run that failed, a cap, an account that changed, a send that did not go. */
export function ChatNotes({
  bridge,
  state,
  room,
  nameOf,
  onSignIn,
  onSendAgain,
  onRetry,
}: {
  bridge: MajarraBridge;
  state: ChatState;
  room: boolean;
  nameOf: (botId: string | undefined) => string;
  /** Opens the accounts, where the engine is signed in. */
  onSignIn?: (() => void) | undefined;
  /** Sends the message a failed run was about once more. Left out where there is none to send. */
  onSendAgain?: (() => void) | undefined;
  /** Sends what the box holds: the message that did not go. */
  onRetry?: (() => void) | undefined;
}) {
  const t = useT();
  const running = state.run !== null;
  const capNote = useCapRoomName(bridge, state.budget?.cap);
  const undecided = state.approvals.some((a) => a.status === 'pending' && a.failures > 0);
  // A secret in the words is said by the notice in the message box.
  const held = GOD_READY && state.sendError === 'SECRET_IN_TEXT';
  const unsent = !held && !undecided && state.sendError !== null && state.sendError !== 'BUSY' && !state.budget && state.sendError !== 'ROOM_EMPTY';
  const alert = undecided ? t('approvalSendFailed') : state.sendError === 'BUSY' ? t('chatBusy') : state.sendError === 'PLAN_MODE' ? t('chatPlanUnsent') : unsent ? t('chatSendFailed') : null;
  const signIn = state.runError === 'AUTH_REQUIRED' ? onSignIn : undefined;
  return (
    <>
      {state.runError && (
        <SuhailNote
          action={
            (signIn || onSendAgain) && (
              <div className="chat-note-actions">
                {signIn && (
                  <button type="button" className="btn btn-primary btn-small" onClick={signIn}>
                    {t('accSignIn')}
                  </button>
                )}
                {onSendAgain && (
                  <button type="button" className="btn btn-small" onClick={onSendAgain}>
                    {t('chatSendAgain')}
                  </button>
                )}
              </div>
            )
          }
        >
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
              { cap: formatUsd(state.budget.capUsd), name: nameOf(state.budget.botId) },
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

      {state.threadId && (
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
        <div role="alert" className="chat-alert">
          <p>{alert}</p>
          {/* Without plan mode it would start on the work: the person sends it themselves. */}
          {unsent && state.sendError !== 'PLAN_MODE' && onRetry && (
            <button type="button" className="btn btn-small" onClick={onRetry}>
              {t('chatSendAgain')}
            </button>
          )}
        </div>
      )}
    </>
  );
}
