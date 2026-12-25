import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { setLastNever, useLastNever } from '../approval/lastNever';
import { NeverNote } from '../approval/NeverNote';
import { OfferedApprovalCard } from '../approval/OfferedApprovalCard';
import { riskClassFor } from '../approval/riskClass';
import type { MajarraBridge } from '../bridge';
import { decideApproval, readRunEvent, type ApprovalDecision } from '../chat/api';
import { useT } from '../i18n';
import { WorkMark } from '../states/WorkMark';
import { familyApprovals, type FamilyApproval } from './api';
import { onTeamLive } from './useTeamLive';

interface FamilyApprovalInput {
  bridge: MajarraBridge | null;
  threadId: string | null;
  /** The question is answered: the cursor goes back to the message box. */
  onAnswered: () => void;
}

/**
 * What a role or a helper of this chat asks, as the card docked to its composer. While none asks, the
 * note about the Never rule the person just made in this chat; null without either.
 */
export function useFamilyApproval({ bridge, threadId, onAnswered }: FamilyApprovalInput): ReactNode {
  const t = useT();
  const [asked, setAsked] = useState<{ of: string; list: readonly FamilyApproval[] } | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  /** How often an answer could not be passed on: each gives the person a fresh card. */
  const [failures, setFailures] = useState(0);
  const read = useCallback(async () => {
    if (!bridge || threadId === null) return;
    const answer = await familyApprovals(bridge, threadId);
    if (answer.ok) setAsked({ of: threadId, list: answer.value });
  }, [bridge, threadId]);
  useEffect(() => {
    if (!bridge || threadId === null) return undefined;
    const again = () => void read();
    again();
    const stops = [
      onTeamLive(bridge, (live) => live.threadId === threadId && again()),
      // A helper with no team around it says so only in its own run.
      bridge.onRunEvent?.((payload) => {
        const run = readRunEvent(payload);
        if (run && run.threadId !== threadId && (run.event.type === 'approval_request' || run.event.type === 'result' || run.event.type === 'error')) again();
      }),
    ];
    window.addEventListener('focus', again);
    return () => {
      window.removeEventListener('focus', again);
      for (const stop of stops) stop?.();
    };
  }, [bridge, threadId, read]);

  const lastNever = useLastNever();
  useEffect(() => () => setLastNever(null), [threadId]);

  const ask = asked !== null && asked.of === threadId ? asked.list[0] : undefined;
  if (!bridge || !ask) return lastNever && <NeverNote key={lastNever.rule.id} made={lastNever} onDone={onAnswered} />;
  const { approvalId, tool, summary, roleLabel } = ask;
  const decide = async (decision: ApprovalDecision, always?: true) => {
    if (sending !== null) return;
    setSending(approvalId);
    const answer = await decideApproval(bridge, { approvalId, decision, ...(always && { always }) });
    setSending(null);
    if (!answer.ok) {
      setFailures((n) => n + 1);
      // It may have been answered or timed out meanwhile.
      return void read();
    }
    setAsked((now) => now && { ...now, list: now.list.filter((a) => a.approvalId !== approvalId) });
    onAnswered();
    void read();
  };
  return (
    <OfferedApprovalCard
      key={`${approvalId}-${String(failures)}`}
      bridge={bridge}
      approvalId={approvalId}
      who={roleLabel ?? t('teamHelper')}
      mark={<WorkMark state="waiting" />}
      focus="ifIdle"
      tool={tool}
      command={summary}
      risk={riskClassFor(tool)}
      busy={sending === approvalId}
      onApprove={() => void decide('approve')}
      onDeny={() => void decide('deny')}
      onAlwaysAllow={() => void decide('approve', true)}
    />
  );
}
