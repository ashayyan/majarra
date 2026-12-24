import { useState, type ReactNode } from 'react';
import { ApprovalCard } from '../approval/ApprovalCard';
import type { JobBlock, JobView } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { problemKey } from '../jobs/JobPanel';
import { purchaseAmount } from '../jobs/purchase';
import type { JobState } from '../jobs/useJob';

type YesNoKind = 'run_check' | 'purchase' | 'payment';

const COPY = {
  run_check: { line: 'jobRunCheckLine', allow: 'jobRunCheckAllow', refuse: 'jobRunCheckRefuse', allowText: 'jobRunCheckAllowText', refuseText: 'jobRunCheckRefuseText' },
  purchase: { line: 'jobPurchaseLine', allow: 'jobPurchaseAllow', refuse: 'jobPurchaseRefuse', allowText: 'jobPurchaseAllowText', refuseText: 'jobPurchaseRefuseText' },
  payment: { line: 'jobBlockPayment', allow: 'jobPaidAllow', refuse: 'jobPurchaseRefuse', allowText: 'jobPaidAllowText', refuseText: 'jobPaidRefuseText' },
} as const satisfies Record<YesNoKind, Record<string, MessageKey>>;

/** The goal's question when a yes or a no answers it; the rest are answered in the plan. */
export function yesNoBlock(job: JobView | null): (JobBlock & { kind: YesNoKind }) | null {
  const block = job?.status === 'blocked' ? job.block : null;
  return block && Object.hasOwn(COPY, block.kind) ? (block as JobBlock & { kind: YesNoKind }) : null;
}

/** A goal's yes-or-no question, docked to the message box like any other approval. */
export function JobAsk({ block, state, mark, onAnswered }: { block: JobBlock & { kind: YesNoKind }; state: JobState; mark?: ReactNode; onAnswered: () => void }) {
  const t = useT();
  const copy = COPY[block.kind];
  // An answer that did not go through gives the person a fresh card.
  const [failures, setFailures] = useState(0);
  const amount = block.kind === 'purchase' ? purchaseAmount(block.prepared) : null;
  const reply = async (yes: boolean) => {
    // A payment happens in the person's browser: the runner only needs their words.
    const sent = await state.answer(t(yes ? copy.allowText : copy.refuseText), undefined, block.kind === 'payment' ? undefined : yes);
    if (sent) onAnswered();
    else setFailures((n) => n + 1);
  };
  return (
    <>
      {failures > 0 && state.problem && (
        <p role="alert" className="chat-alert">
          {t(problemKey(state.problem))}
        </p>
      )}
      <ApprovalCard
        key={failures}
        mark={mark}
        title={block.question}
        line={t(copy.line)}
        tool=""
        command={block.prepared ?? ''}
        risk={null}
        action={amount ? fillTemplate(t('jobPurchaseAllowFor'), { amount }) : t(copy.allow)}
        refuse={t(copy.refuse)}
        busy={state.busy}
        focus={failures === 0 ? 'take' : 'ifIdle'}
        onApprove={() => void reply(true)}
        onDeny={() => void reply(false)}
      />
    </>
  );
}
