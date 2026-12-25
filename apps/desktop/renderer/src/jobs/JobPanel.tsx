import { useEffect, useId, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { JOB_ANSWER_MAX, JOB_BUDGET_MAX_USD, JOB_GOAL_MAX, type JobBlock, type JobEvidence, type JobHelperStatus, type JobHelperView, type JobItemView, type JobTries, type JobView } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { fillTemplate, formatUsd } from '../galaxy/model';
import { formatLatency } from '../chat/replyMeta';
import { cents, estimatedCents, formatCount } from '../usage/format';
import { LineIcon } from '../icons/LineIcon';
import { Planet } from '../planets/Planet';
import type { PlanetState } from '../planets/engine';
import type { PlanetColor } from '../planets/looks';
import { isJobActive, type SiteWarningView } from './api';
import type { JobProblem, JobState } from './useJob';
import { ConnectApps } from './ConnectApps';
import { HELD, HeldKey } from '../godmode/HeldKey';
import { SecretPaste } from '../godmode/SecretPaste';
import { SECRET_NAME } from '../godmode/api';
import { purchaseAmount } from './purchase';
import { StepMark, type StepMarkState } from './StepMark';
import { TRIES_DEFAULT, TriesField } from './TriesField';
import { isSkipped, stepCount } from './steps';
import { currentPosition, helpersOf, jobTree, waitsFor, type JobNode } from './tree';

/** A translated line with one bot- or person-written value in it, isolated in its own direction. */
function Slotted({ template, slot, value, ltr = false }: { template: string; slot: string; value: string; ltr?: boolean }) {
  const [before, after = ''] = template.split(`{${slot}}`);
  return (
    <>
      {before}
      <bdi dir={ltr ? 'ltr' : 'auto'}>{value}</bdi>
      {after}
    </>
  );
}

/**
 * A budget field's value: undefined when empty, NaN when it is not an amount main takes
 * (above 0 and up to JOB_BUDGET_MAX_USD), else the amount.
 */
export function readBudget(text: string): number | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return undefined;
  const n = Number(trimmed);
  return Number.isFinite(n) && n > 0 && n <= JOB_BUDGET_MAX_USD ? n : Number.NaN;
}

const PROBLEM_COPY: Readonly<Record<string, MessageKey>> = {
  JOB_OPEN: 'jobErrOpen',
  NOT_FOUND: 'jobErrNotFound',
  UNAVAILABLE: 'jobErrUnavailable',
  BAD_RESPONSE: 'jobErrBadResponse',
};

export function problemKey(problem: JobProblem): MessageKey {
  if (problem.code === 'STALE') return problem.action === 'answer' ? 'jobErrStaleAnswer' : 'jobErrStaleCancel';
  return PROBLEM_COPY[problem.code] ?? 'jobErrOther';
}

/**
 * The item being worked while the job runs: the first open one whose subtasks are all done
 * (agents, 2026-12-19), else the first one not done.
 */
const currentIndex = (job: JobView) => {
  const at = currentPosition(job);
  return at >= 0 ? job.items.findIndex((i) => i.position === at) : job.items.findIndex((i) => i.status !== 'done');
};

/** How many steps are proven, and how many the person left out. */
export function jobStepsText(job: JobView, t: (key: MessageKey) => string): string {
  const { done, skipped, total } = stepCount(job.items);
  return fillTemplate(t(skipped > 0 ? 'jobStepsSkipped' : 'jobStatusRunning'), { done: String(done), total: String(total), skipped: String(skipped) });
}

/** The job's state in words, as its status line says it. */
export function jobStatusText(job: JobView, t: (key: MessageKey) => string): string {
  switch (job.status) {
    case 'planning':
      return t('jobStatusPlanning');
    case 'running':
      return job.items.length === 0 ? t('jobStatusWorking') : jobStepsText(job, t);
    case 'blocked':
      return t('jobStatusBlocked');
    case 'done':
      return job.items.some(isSkipped) ? fillTemplate(t('jobStatusDoneSkipped'), { steps: jobStepsText(job, t) }) : t('jobStatusDone');
    case 'failed':
      return t('jobStatusFailed');
    case 'cancelled':
      return t('jobStatusCancelled');
  }
}

/** One item's state in words (never only a mark). */
export function itemStateKey(job: JobView, item: JobItemView, index: number): MessageKey {
  if (item.status === 'done') return 'jobItemDone';
  if (item.status === 'failed') return isSkipped(item) ? 'godItemSkipped' : 'jobItemFailed';
  if (item.parked && isJobActive(job)) return 'jobItemNeedsYou';
  if (job.status === 'blocked' && (job.block?.position === item.position || (job.block?.position === undefined && index === currentIndex(job)))) {
    return 'jobItemNeedsYou';
  }
  if (job.status === 'running' && index === currentIndex(job)) return item.attempts > 0 && item.lastFailure ? 'jobItemRetrying' : 'jobItemCurrent';
  if (job.status === 'failed' || job.status === 'cancelled' || job.status === 'done') return 'jobItemNotDone';
  return 'jobItemOpen';
}

const EVIDENCE_COPY = {
  file: 'jobEvidenceFile',
  url: 'jobEvidenceUrl',
  check: 'jobEvidenceCheck',
  site: 'jobEvidenceSite',
  mail: 'jobEvidenceMail',
  queue: 'jobEvidenceQueue',
  document: 'jobEvidenceDocument',
} as const;

/** The part of a step's evidence the panel shows after its words. */
function evidenceValue(e: JobEvidence): string {
  if (e.kind === 'file' || e.kind === 'document') return e.path;
  if (e.kind === 'url' || e.kind === 'site') return e.url;
  if (e.kind === 'mail') return [e.from, e.subject].filter((v): v is string => v !== undefined).join(', ');
  if (e.kind === 'queue') return e.queue;
  return e.name;
}

/** Agents (2026-12-19): who a step is planned for, in words. */
const BY_WORDS = { self: 'agentsByBot', helpers: 'agentsByHelpers' } as const satisfies Record<string, MessageKey>;

/** The mark beside a step, per state. */
const ITEM_MARK: Partial<Record<MessageKey, StepMarkState>> = {
  jobItemDone: 'done',
  jobItemFailed: 'failed',
  jobItemNeedsYou: 'waiting',
  jobItemCurrent: 'working',
  jobItemRetrying: 'working',
  jobItemNotDone: 'stopped',
  godItemSkipped: 'stopped',
};

/** States the mark shows on its own; their words are kept for a screen reader. */
const QUIET_STATES: ReadonlySet<MessageKey> = new Set<MessageKey>(['jobItemDone', 'jobItemOpen']);

/**
 * One step: its mark and title, and under them the one thing worth knowing now (why the
 * last try failed, what it waits for, its proof). What proves it, who does it, what it uses and how
 * often it was tried are one press away. Its helpers and sub-steps sit under it, one step in.
 */
function JobItem({ job, node, onOpenThread, plan }: { job: JobView; node: JobNode; onOpenThread?: ((threadId: string) => void) | undefined; plan: boolean }) {
  const t = useT();
  const { item, children } = node;
  const index = job.items.findIndex((i) => i.position === item.position);
  const state = itemStateKey(job, item, index);
  const helpers = helpersOf(job, item.position);
  const subtasksDone = children.filter((c) => c.item.status === 'done').length;

  const evidence = item.evidence ? (
    <p className="job-item-evidence">
      <Slotted template={t(EVIDENCE_COPY[item.evidence.kind])} slot="value" value={evidenceValue(item.evidence)} ltr />
    </p>
  ) : (
    <p className="job-item-evidence">{fillTemplate(t('agentsSubtasksProve'), { done: String(subtasksDone), total: String(children.length) })}</p>
  );
  const working = state === 'jobItemCurrent' || state === 'jobItemRetrying' || state === 'jobItemNeedsYou';
  const first = item.status === 'open' && !item.parked ? waitsFor(job, item) : [];
  const failure = item.status !== 'done' && state !== 'godItemSkipped' && item.lastFailure !== null && item.lastFailure !== '';
  // In sight: at most a line or two. The evidence shows while the step is worked, or when only its sub-steps prove it.
  const evidenceInSight = (item.evidence === null && !(item.status === 'done' && item.proof)) || (working && !failure && item.waiting !== true);
  const more: ReactNode[] = [];
  if (!evidenceInSight) more.push(<div key="evidence">{evidence}</div>);
  if (item.by !== undefined || helpers.length > 0) {
    more.push(
      <p key="by" className="job-item-by">
        {t(BY_WORDS[helpers.length > 0 ? 'helpers' : (item.by ?? 'self')])}
      </p>,
    );
  }
  if (item.needs.length > 0) {
    more.push(
      <p key="needs" className="job-item-needs">
        <Slotted template={t('jobItemNeeds')} slot="value" value={item.needs.join(', ')} ltr />
      </p>,
    );
  }
  if (failure && item.attempts > 0) {
    more.push(
      <p key="attempts" className="job-item-attempts">
        {fillTemplate(t('jobAttempts'), { count: String(item.attempts) })}
      </p>,
    );
  }

  const head = (
    <>
      <StepMark state={ITEM_MARK[state] ?? 'open'} className="job-item-mark" />
      <span className="job-item-title">
        <bdi>{item.title}</bdi>
      </span>
      <span className={QUIET_STATES.has(state) ? 'sr-only' : 'job-item-state'}>{t(state)}</span>
    </>
  );
  return (
    <li className="job-item" data-status={item.status} data-state={state} aria-current={working ? 'step' : undefined} data-subtasks={children.length > 0 ? children.length : undefined}>
      {more.length > 0 ? (
        <details className="job-item-fold">
          <summary className="job-item-head">
            {head}
            <LineIcon name="chevron" size={14} className="job-item-chevron" />
          </summary>
          <div className="job-item-more">{more}</div>
        </details>
      ) : (
        <div className="job-item-head">{head}</div>
      )}
      <div className="job-item-body">
        {item.waiting === true && item.status === 'open' && <p className="job-item-waiting">{t('jobItemWaiting')}</p>}
        {item.parked && item.status === 'open' && (
          <p className="job-item-waiting" dir="auto">
            {item.parked.text}
          </p>
        )}
        {first.length > 0 && isJobActive(job) && (
          <p className="job-item-waiting">{fillTemplate(t(first.length === 1 ? 'godItemAfterOne' : 'godItemAfterMany'), { steps: first.map((p) => String(p + 1)).join(', ') })}</p>
        )}
        {item.pays && item.status === 'open' && <p className="job-item-pays">{t('jobItemPays')}</p>}
        {item.status === 'done' && item.proof && (
          <p className="job-item-proof">
            <span className="sr-only">{t('jobProof')}</span> <bdi dir="auto">{item.proof}</bdi>
          </p>
        )}
        {failure && (
          <p className="job-item-failure">
            <Slotted template={t('jobLastFailure')} slot="value" value={item.lastFailure ?? ''} />
          </p>
        )}
        {evidenceInSight && evidence}
        {helpers.length > 0 && <JobHelpers helpers={helpers} label={t('agentsStepHelpers')} onOpenThread={onOpenThread} plan={plan} />}
        {children.length > 0 && (
          <ol className="job-items job-subitems" aria-label={fillTemplate(t('agentsSubtasksLabel'), { title: item.title })}>
            {children.map((child) => (
              <JobItem key={child.item.position} job={job} node={child} onOpenThread={onOpenThread} plan={plan} />
            ))}
          </ol>
        )}
      </div>
    </li>
  );
}

const BLOCK_LINE: Partial<Record<JobBlock['kind'], MessageKey>> = {
  login: 'jobBlockLogin',
  captcha: 'jobBlockCaptcha',
  stuck: 'jobBlockStuck',
  connect: 'jobBlockConnect',
  clarify: 'jobBlockClarify',
  parked: 'godBlockParked',
  god_over: 'godBlockOver',
};

/** Kinds where the step was the person's to do elsewhere: Continue alone is the answer. */
const answerOptional = (kind: JobBlock['kind']) => kind === 'login' || kind === 'payment' || kind === 'captcha' || kind === 'cap' || kind === 'connect' || kind === 'parked' || kind === 'god_over';

type ApprovalKind = 'run_check' | 'purchase' | 'payment';
const isApproval = (block: JobBlock): block is JobBlock & { kind: ApprovalKind } =>
  block.kind === 'run_check' || block.kind === 'purchase' || block.kind === 'payment';

/** The words of a yes-or-no question, per kind. */
const APPROVAL_COPY = {
  run_check: {
    line: 'jobRunCheckLine',
    shown: 'jobRunCheckRuns',
    allow: 'jobRunCheckAllow',
    refuse: 'jobRunCheckRefuse',
    allowText: 'jobRunCheckAllowText',
    refuseText: 'jobRunCheckRefuseText',
  },
  purchase: {
    line: 'jobPurchaseLine',
    shown: 'jobPurchaseShown',
    allow: 'jobPurchaseAllow',
    refuse: 'jobPurchaseRefuse',
    allowText: 'jobPurchaseAllowText',
    refuseText: 'jobPurchaseRefuseText',
  },
  payment: {
    line: 'jobBlockPayment',
    shown: 'jobPurchaseShown',
    allow: 'jobPaidAllow',
    refuse: 'jobPurchaseRefuse',
    allowText: 'jobPaidAllowText',
    refuseText: 'jobPaidRefuseText',
  },
} as const satisfies Record<string, Record<string, MessageKey>>;

/**
 * A yes-or-no block. `run_check`: the job's check would run a workspace script on the person's
 * computer, shown exactly as it would run, and only "Run it" lets it run. `purchase` (P11-B8): a
 * step that books or buys, with what the bot got ready; only the button that says what it costs
 * ("Buy for $11.28") lets it through.
 * `payment`: the person pays in their own browser; the same card as a purchase, with "I've paid".
 */
function ApprovalQuestion({ block, state }: { block: JobBlock & { kind: ApprovalKind }; state: JobState }) {
  const t = useT();
  const id = useId();
  const copy = APPROVAL_COPY[block.kind];
  const code = block.kind === 'run_check';
  const pays = !code;
  const amount = block.kind === 'purchase' ? purchaseAmount(block.prepared) : null;
  const reply = (approve: boolean) => {
    if (state.busy) return;
    // A payment happens in the person's browser: the runner only needs their words.
    void state.answer(t(approve ? copy.allowText : copy.refuseText), undefined, block.kind === 'payment' ? undefined : approve);
  };
  return (
    <section className={pays ? 'job-ask job-ask--pay' : 'job-ask'} aria-labelledby={`${id}-h`}>
      <div className="job-ask-head">
        <h4 id={`${id}-h`} className="job-ask-title">
          {t('jobQuestionHeading')}
        </h4>
        {pays && <p className="job-pay-tag">{t('jobPayTag')}</p>}
      </div>
      <p className="job-ask-question">
        <bdi>{block.question}</bdi>
      </p>
      <p className="job-ask-line">{t(copy.line)}</p>
      {block.prepared && (
        <div className="job-prepared">
          <p className="field-label">{t(copy.shown)}</p>
          {code ? (
            <pre className="job-prepared-text job-prepared-code" tabIndex={0}>
              {block.prepared}
            </pre>
          ) : (
            <p className="job-prepared-text" dir="auto">
              {block.prepared}
            </p>
          )}
        </div>
      )}
      <div className="job-actions">
        <button type="button" className="btn btn-primary" aria-disabled={state.busy} onClick={() => reply(true)}>
          {amount ? fillTemplate(t('jobPurchaseAllowFor'), { amount }) : t(copy.allow)}
        </button>
        <button type="button" className="btn" aria-disabled={state.busy} onClick={() => reply(false)}>
          {t(copy.refuse)}
        </button>
      </div>
    </section>
  );
}

/** The name main put in its question: it has no field of its own. */
const askedName = (question: string): string | null => {
  const name = /saved as "([^"]+)"/.exec(question)?.[1];
  return name !== undefined && SECRET_NAME.test(name) ? name : null;
};

/** A secret the step needs: it goes from the box into the vault, never into the chat, and the goal goes on. */
function SecretQuestion({ block, state }: { block: JobBlock; state: JobState }) {
  const t = useT();
  const id = useId();
  const { saveSecret } = state;
  return (
    <section className="job-ask" aria-labelledby={`${id}-h`}>
      <h4 id={`${id}-h`} className="job-ask-title">
        {t('jobQuestionHeading')}
      </h4>
      <p className="job-ask-question">
        <bdi>{block.question}</bdi>
      </p>
      <SecretPaste name={askedName(block.question)} save={async (name, value) => (await saveSecret?.(name, value)) ?? false} onSaved={() => void state.answer(t('jobAnswerDefault'))} />
      <div className="job-actions">
        <button type="button" className="btn btn-quiet" aria-disabled={state.busy} onClick={() => !state.busy && void state.answer(t('godSecretWithout'))}>
          {t('godSecretGoOn')}
        </button>
      </div>
    </section>
  );
}

function JobQuestion({ job, block, state }: { job: JobView; block: JobBlock; state: JobState }) {
  const t = useT();
  const id = useId();
  const [text, setText] = useState('');
  const [budget, setBudget] = useState('');
  const [error, setError] = useState<'text' | 'budget' | null>(null);
  const optional = answerOptional(block.kind);
  const held = state.problem?.action === 'answer' && state.problem.code === HELD;
  const cap = block.kind === 'cap';
  // P12-K4: the apps a connect question names, connected right here when the catalogue has them.
  const appList = block.kind === 'connect' ? (block.apps ?? []).join(',') : '';
  const apps = useMemo(() => (appList === '' ? [] : appList.split(',')), [appList]);
  const connectHere = apps.length > 0 && state.connectApps !== undefined;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (state.busy) return;
    const answer = text.trim() === '' ? (optional ? t('jobAnswerDefault') : '') : text;
    if (answer === '') return setError('text');
    const amount = cap ? readBudget(budget) : undefined;
    if (amount !== undefined && Number.isNaN(amount)) return setError('budget');
    setError(null);
    await reply(answer, amount);
  };
  const reply = async (answer: string, amount?: number, secretOk?: true) => {
    if (await state.answer(answer, cap ? (amount ?? null) : undefined, undefined, secretOk)) setText('');
  };

  const line = cap
    ? job.budgetUsd !== null
      ? fillTemplate(t('jobBlockCap'), { budget: formatUsd(job.budgetUsd) })
      : t('jobBlockCapNone')
    : connectHere
      ? t('jobBlockConnectHere')
      : BLOCK_LINE[block.kind]
        ? t(BLOCK_LINE[block.kind] as MessageKey)
        : null;

  return (
    <form className="job-ask" aria-labelledby={`${id}-h`} onSubmit={(e) => void submit(e)} noValidate>
      <h4 id={`${id}-h`} className="job-ask-title">
        {t('jobQuestionHeading')}
      </h4>
      <p id={`${id}-q`} className="job-ask-question">
        <bdi>{block.question}</bdi>
      </p>
      {block.questions && block.questions.length > 0 && (
        <ol className="job-clarify" aria-label={t('jobClarifyQuestions')}>
          {block.questions.map((q, i) => (
            <li key={i} dir="auto">
              {q}
            </li>
          ))}
        </ol>
      )}
      {line && <p className="job-ask-line">{line}</p>}
      {/* What each parked step waits for stands with its buttons in the report. */}
      {block.prepared && block.kind !== 'parked' && (
        <div className="job-prepared">
          <p className="field-label">{t('jobPrepared')}</p>
          <p className="job-prepared-text" dir="auto">
            {block.prepared}
          </p>
        </div>
      )}
      {connectHere && state.connectApps && (
        <ConnectApps
          apps={apps}
          tools={state.connectApps}
          busy={state.busy}
          onAllConnected={(names) => void state.answer(fillTemplate(t('jobConnectedAnswer'), { apps: names.join(', ') }))}
        />
      )}
      {cap && (
        <div className="field-group">
          <label htmlFor={`${id}-b`} className="field-label">
            {t('jobNewBudgetLabel')}
          </label>
          <input
            id={`${id}-b`}
            className="field job-input job-input--money"
            type="number"
            inputMode="decimal"
            min="0.01"
            max={JOB_BUDGET_MAX_USD}
            step="0.01"
            value={budget}
            aria-invalid={error === 'budget'}
            aria-describedby={`${id}-bh`}
            onChange={(e) => setBudget(e.target.value)}
          />
          <p id={`${id}-bh`} className={error === 'budget' ? 'field-error' : 'field-hint'}>
            {error === 'budget' ? t('jobBudgetInvalid') : t('jobNewBudgetHint')}
          </p>
        </div>
      )}
      <div className="field-group">
        <label htmlFor={`${id}-a`} className="field-label">
          {t(optional ? 'jobAnswerOptionalLabel' : 'jobAnswerLabel')}
        </label>
        <textarea
          id={`${id}-a`}
          className="field job-input"
          dir="auto"
          rows={3}
          maxLength={JOB_ANSWER_MAX}
          value={text}
          aria-invalid={error === 'text'}
          aria-describedby={error === 'text' ? `${id}-q ${id}-ae` : `${id}-q`}
          onChange={(e) => setText(e.target.value)}
        />
        {error === 'text' && (
          <p id={`${id}-ae`} className="field-error">
            {t('jobAnswerEmpty')}
          </p>
        )}
      </div>
      {held && <HeldKey busy={state.busy} onSendAsIs={() => void reply(text, undefined, true)} />}
      <div className="job-actions">
        <button type="submit" className="btn btn-primary" aria-disabled={state.busy}>
          {t('jobContinue')}
        </button>
      </div>
    </form>
  );
}

/** P12-D3: how long the start form waits after typing before it checks the goal's sites. */
const SITE_WARNING_DELAY_MS = 400;

function JobStartForm({ state, draft, onClose }: { state: JobState; draft: string; onClose: () => void }) {
  const t = useT();
  const id = useId();
  const [goal, setGoal] = useState(draft.slice(0, JOB_GOAL_MAX));
  const [budget, setBudget] = useState('');
  const [tries, setTries] = useState<JobTries>(TRIES_DEFAULT);
  const [error, setError] = useState<'goal' | 'budget' | null>(null);
  const [warnings, setWarnings] = useState<SiteWarningView[]>([]);
  const lookUp = state.siteWarnings;

  // P12-D3: a short pause after typing, then ask main which sites in the goal often stop bots.
  useEffect(() => {
    if (!lookUp) return;
    let live = true;
    const timer = setTimeout(() => {
      void lookUp(goal).then((found) => {
        if (live) setWarnings(found);
      });
    }, SITE_WARNING_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [goal, lookUp]);
  const shownWarnings = goal.trim() === '' ? [] : warnings;

  const submit = async (e?: FormEvent, secretOk?: true) => {
    e?.preventDefault();
    if (state.busy) return;
    const trimmed = goal.trim();
    if (trimmed === '') return setError('goal');
    const amount = readBudget(budget);
    if (amount !== undefined && Number.isNaN(amount)) return setError('budget');
    setError(null);
    if (await state.start(trimmed, amount, undefined, { tries, ...(secretOk && { secretOk }) })) onClose();
  };

  return (
    <form className="job job-start" aria-labelledby={`${id}-h`} onSubmit={(e) => void submit(e)} noValidate>
      <h3 id={`${id}-h`} className="job-title">
        {t('jobStartTitle')}
      </h3>
      <p className="field-hint">{t('jobStartHint')}</p>
      <div className="field-group">
        <label htmlFor={`${id}-g`} className="field-label">
          {t('jobGoalLabel')}
        </label>
        <textarea
          id={`${id}-g`}
          className="field job-input"
          dir="auto"
          rows={3}
          maxLength={JOB_GOAL_MAX}
          value={goal}
          aria-invalid={error === 'goal'}
          aria-describedby={error === 'goal' ? `${id}-ge` : undefined}
          // The form opens on a click: the goal box is where the person goes next.
          autoFocus
          onChange={(e) => setGoal(e.target.value)}
        />
        {error === 'goal' && (
          <p id={`${id}-ge`} className="field-error">
            {t('jobGoalEmpty')}
          </p>
        )}
      </div>
      <div className="field-group">
        <label htmlFor={`${id}-b`} className="field-label">
          {t('jobBudgetLabel')}
        </label>
        <input
          id={`${id}-b`}
          className="field job-input job-input--money"
          type="number"
          inputMode="decimal"
          min="0.01"
          max={JOB_BUDGET_MAX_USD}
          step="0.01"
          value={budget}
          aria-invalid={error === 'budget'}
          aria-describedby={`${id}-bh`}
          onChange={(e) => setBudget(e.target.value)}
        />
        <p id={`${id}-bh`} className={error === 'budget' ? 'field-error' : 'field-hint'}>
          {error === 'budget' ? t('jobBudgetInvalid') : t('jobBudgetHint')}
        </p>
      </div>
      <TriesField value={tries} onChange={setTries} />
      {shownWarnings.length > 0 && (
        <ul className="job-site-warnings" aria-live="polite">
          {shownWarnings.map((w) => (
            <li key={w.host} className="field-hint">
              {fillTemplate(t(w.reason === 'learned' ? 'jobSiteWarningLearned' : 'jobSiteWarningKnown'), { host: w.host })}
            </li>
          ))}
        </ul>
      )}
      {state.problem?.action === 'start' &&
        (state.problem.code === HELD ? (
          <HeldKey busy={state.busy} onSendAsIs={() => void submit(undefined, true)} />
        ) : (
          <p role="alert" className="job-problem">
            {t(problemKey(state.problem))}
          </p>
        ))}
      <div className="job-actions">
        <button type="submit" className="btn btn-primary" aria-disabled={state.busy}>
          {t('jobStart')}
        </button>
        <button type="button" className="btn btn-quiet" onClick={onClose}>
          {t('jobCancelForm')}
        </button>
      </div>
    </form>
  );
}

const HELPER_WORDS: Record<JobHelperStatus, MessageKey> = {
  running: 'jobHelperRunning',
  done: 'jobHelperDone',
  error: 'jobHelperError',
  cancelled: 'jobHelperCancelled',
  budget: 'jobHelperBudget',
};

const HELPER_MARK: Record<JobHelperStatus, StepMarkState> = {
  running: 'working',
  done: 'done',
  error: 'failed',
  cancelled: 'stopped',
  budget: 'stopped',
};

/**
 * P11-B11: the helpers the job's runs handed parts to, each with its title, how it stands and what
 * it spent. Their spend and usage are already in the job's lines above.
 */
function JobHelpers({
  helpers,
  label,
  onOpenThread,
  plan,
}: {
  helpers: readonly JobHelperView[];
  label?: string;
  onOpenThread?: ((threadId: string) => void) | undefined;
  plan: boolean;
}) {
  const t = useT();
  const id = useId();
  return (
    <div className="job-helpers">
      <h4 id={id} className="job-helpers-title">
        {label ?? t('jobHelpersLabel')}
      </h4>
      <ul aria-labelledby={id}>
        {helpers.map((h) => (
          <li key={h.threadId} className="job-helper" data-status={h.status} data-depth={h.depth === 2 ? 2 : undefined}>
            <StepMark state={HELPER_MARK[h.status]} className="job-helper-mark" />
            <bdi className="job-helper-name" dir="auto">
              {h.title}
            </bdi>
            <span className="job-helper-meta">
              <span className="job-helper-state">{t(HELPER_WORDS[h.status])}</span>
              {h.costUsd > 0 && !plan && (
                <bdi className="job-helper-cost" dir="ltr">
                  {cents(h.costUsd)}
                </bdi>
              )}
            </span>
            {onOpenThread && (
              // Agents (2026-12-19): the helper's own chat, where its work is.
              <button
                type="button"
                className="btn btn-small btn-quiet job-helper-open"
                aria-label={fillTemplate(t('agentsOpenHelperNamed'), { title: h.title })}
                onClick={() => onOpenThread(h.threadId)}
              >
                {t('agentsOpenHelper')}
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

interface JobPanelProps {
  state: JobState;
  /** The start form is open (the header button). */
  formOpen: boolean;
  onFormClose: () => void;
  /** What the composer holds: the goal starts from it. */
  draft: string;
  /** Agents (2026-12-19): open a helper's own chat. Absent: helpers show without a way to open them. */
  onOpenThread?: ((threadId: string) => void) | undefined;
  /** The bot works on a plan: money shows only against a limit the person set. */
  plan?: boolean;
  /** The bot doing the job: its planet stands beside the goal. Absent in a chat with no bot. */
  bot?: { id?: string | undefined; color: PlanetColor } | undefined;
}

/** How the bot's planet stands while its job does. The status line says the same in words. */
const PLANET_STATE: Readonly<Record<JobView['status'], PlanetState>> = {
  planning: 'thinking',
  running: 'thinking',
  blocked: 'waiting',
  done: 'idle',
  failed: 'error',
  cancelled: 'idle',
};

/** A goal longer than this (or of several lines) is folded: the steps are what the panel is for. */
const GOAL_FOLD = 160;

/** The goal, as the panel's heading. A long one shows its first lines, with a button for the rest. */
function JobGoal({ id, goal }: { id: string; goal: string }) {
  const t = useT();
  const [whole, setWhole] = useState(false);
  const long = goal.length > GOAL_FOLD || goal.split('\n').length > 3;
  return (
    <>
      <h3 id={id} className="job-goal" tabIndex={-1} data-focus="title" dir="auto" data-long={long || undefined} data-folded={(long && !whole) || undefined}>
        {goal}
      </h3>
      {long && (
        <button type="button" className="btn btn-quiet btn-small job-goal-more" aria-expanded={whole} aria-controls={id} onClick={() => setWhole((w) => !w)}>
          {t(whole ? 'jobGoalLess' : 'jobGoalMore')}
        </button>
      )}
    </>
  );
}

/**
 * P11-F1 goal mode in the chat: the start form, then the job live. Its goal as the heading, a status
 * line in words (announced politely, once per change), the one open question with what the bot
 * prepared, answered here with Continue, then the steps with the proof of each once done, and last
 * what it spent and used. Stop while it works. Never asks for a card or a password: those steps are the
 * person's own, in their own browser.
 */
export function JobPanel({ state, formOpen, onFormClose, draft, onOpenThread, plan = false, bot }: JobPanelProps) {
  const t = useT();
  const id = useId();
  const { job } = state;
  const working = Boolean(job && isJobActive(job));
  const showForm = formOpen && !working;
  // A job started elsewhere (or found by JOB_OPEN) closes the form, so it never comes back later on its own.
  useEffect(() => {
    if (formOpen && working) onFormClose();
  }, [formOpen, working, onFormClose]);
  if (!job && !showForm) return null;
  if (showForm) return <JobStartForm state={state} draft={draft} onClose={onFormClose} />;
  if (!job) return null;

  const active = isJobActive(job);
  const { problem } = state;
  return (
    <section className="job" aria-label={t('jobHeading')} data-status={job.status}>
      <div className="job-head">
        {bot && (
          <span className="job-planet" aria-hidden="true">
            <Planet
              color={bot.color}
              // A turn of its own: planets that share an id share a state, and the bot's in the sidebar may differ.
              id={bot.id === undefined ? undefined : `${bot.id}:job`}
              size={56}
              state={PLANET_STATE[job.status]}
              label={jobStatusText(job, t)}
              moons={job.helpers.filter((h) => h.status === 'running').length}
            />
          </span>
        )}
        <div className="job-headline">
          <JobGoal id={`${id}-h`} goal={job.goal} />
          <p className="job-status" aria-live="polite">
            {jobStatusText(job, t)}
          </p>
        </div>
        {active && (
          <button type="button" className="btn btn-bad btn-small job-stop" aria-disabled={state.busy} onClick={() => !state.busy && void state.cancel()}>
            {t('jobStop')}
          </button>
        )}
      </div>
      {/* What needs the person comes before the steps, so it is the first thing in the panel. */}
      {job.status === 'blocked' && job.block && (
        isApproval(job.block) ? (
          <ApprovalQuestion key={`${job.id}:${job.block.kind}:${job.block.position ?? ''}:${job.block.prepared ?? ''}`} block={job.block} state={state} />
        ) : job.block.kind === 'secret' ? (
          <SecretQuestion key={`${job.id}:secret:${job.block.question}`} block={job.block} state={state} />
        ) : (
          <JobQuestion key={`${job.id}:${job.block.kind}:${job.block.position ?? ''}:${job.block.question}`} job={job} block={job.block} state={state} />
        )
      )}
      {/* Words held back for a key say so beside the box they are in. */}
      {problem && problem.code !== HELD && (
        <p role="alert" className="job-problem">
          {t(problemKey(problem))}
        </p>
      )}
      {job.items.length > 0 && (
        <ol className="job-items" aria-label={t('jobStepsLabel')}>
          {jobTree(job.items).map((node) => (
            <JobItem key={node.item.position} job={job} node={node} onOpenThread={onOpenThread} plan={plan} />
          ))}
        </ol>
      )}
      {/* Helpers a step started show under that step; the rest (started while planning) here. */}
      {job.helpers.some((h) => h.step === undefined) && <JobHelpers helpers={job.helpers.filter((h) => h.step === undefined)} onOpenThread={onOpenThread} plan={plan} />}
      <div className="job-foot">
        <JobSpend job={job} plan={plan} />
        {job.usage.runs > 0 && <JobUsageLine job={job} />}
        {job.persist === true && active && <p className="job-goal-mode">{t('agentsGoalModeOnJob')}</p>}
      </div>
    </section>
  );
}

/** What the job spent: against the limit the person set, or on its own for a bot that pays per use. */
function JobSpend({ job, plan }: { job: JobView; plan: boolean }) {
  const t = useT();
  if (job.budgetUsd === null && (plan || job.spentUsd <= 0)) return null;
  return (
    <p className="job-spend" data-cost-estimated={job.spentEstimated ? 'true' : undefined} title={job.spentEstimated ? t('costEstimatedHint') : undefined}>
      {job.budgetUsd !== null ? (
        fillTemplate(t('jobSpent'), { spent: estimatedCents(job.spentUsd, job.spentEstimated), budget: formatUsd(job.budgetUsd) })
      ) : (
        <Slotted template={t('jobSpentNoBudget')} slot="spent" value={estimatedCents(job.spentUsd, job.spentEstimated)} ltr />
      )}
      {job.spentEstimated && <span className="sr-only"> {t('costEstimatedWord')}</span>}
    </p>
  );
}

/** P11-F4: what the job's runs used so far: tokens in and out. */
export function jobUsageText(job: JobView, t: (key: MessageKey) => string): string {
  const { usage } = job;
  return fillTemplate(t('jobUsage'), {
    input: formatCount(usage.inputTokens),
    output: formatCount(usage.outputTokens),
  });
}

/** The tokens, and at the end of the line how long the bot worked. */
function JobUsageLine({ job }: { job: JobView }) {
  const t = useT();
  return (
    <p className="job-usage">
      <span>{jobUsageText(job, t)}</span>{' '}
      {job.usage.workMs > 0 && (
        <span className="job-time">
          <span className="sr-only">{t('runPanelTime')} </span>
          {formatLatency(job.usage.workMs)}
        </span>
      )}
    </p>
  );
}
