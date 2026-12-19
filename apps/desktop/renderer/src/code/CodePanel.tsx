import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { ApprovalCard } from '../approval/ApprovalCard';
import { useLocale, useT, type MessageKey } from '../i18n';
import type { Locale } from '../i18n/locales';
import {
  applyWorktree,
  askShare,
  commitWorktree,
  decideShare,
  openPullRequest,
  createWorktree,
  discardWorktree,
  getDiff,
  getWorktree,
  splitRows,
  type ApplyProblem,
  type AskProblem,
  type CommitProblem,
  type DecideProblem,
  type ShareAsk,
  type CreateProblem,
  type DiffFile,
  type DiffLine,
  type Worktree,
  type WorktreeDiff,
} from './api';

/**
 * P7-F1 (ROADMAP R2, the T3 Code idea): a chat's own git copy and what changed in it. The diff is
 * always left to right, inside the RTL shell, as code reads; the panel's own words follow the
 * app's language. Commit stays on the chat's branch. Bringing the work into the person's branch
 * and deleting the copy each take a second press that says what will happen. Pushing the branch to
 * GitHub and opening a pull request each show the approval card for that one step (repo, branch,
 * remote) and happen only on its Allow; there is no Always allow here.
 */

const CREATE_WORDS: Readonly<Record<CreateProblem, MessageKey | null>> = {
  cancelled: null,
  exists: 'codeErrExists',
  not_a_repo: 'codeErrNotRepo',
  no_commits: 'codeErrNoCommits',
  git_missing: 'codeErrGitMissing',
  room: 'codeErrRoom',
  failed: 'codeErrFailed',
};
const COMMIT_WORDS: Readonly<Record<CommitProblem, MessageKey>> = {
  none: 'codeErrNone',
  nothing: 'codeErrNothing',
  no_identity: 'codeErrNoIdentity',
  failed: 'codeErrFailed',
};
const APPLY_WORDS: Readonly<Record<ApplyProblem, MessageKey>> = {
  none: 'codeErrNone',
  uncommitted: 'codeErrUncommitted',
  nothing: 'codeErrNothingToApply',
  target_dirty: 'codeErrTargetDirty',
  detached: 'codeErrDetached',
  conflict: 'codeErrConflict',
  failed: 'codeErrFailed',
};
const ASK_WORDS: Readonly<Record<AskProblem, MessageKey>> = {
  none: 'codeErrNone',
  uncommitted: 'codeErrUncommitted',
  nothing: 'codeErrNothingToPush',
  no_remote: 'codeErrNoRemote',
  not_github: 'codeErrNotGithub',
  no_connection: 'codeErrNoGithub',
  default_branch: 'codeErrDefaultBranch',
  up_to_date: 'codeErrUpToDate',
  not_pushed: 'codeErrNotPushed',
  auth: 'codeErrGithubAuth',
  forbidden: 'codeErrGithubForbidden',
  offline: 'codeErrGithubOffline',
  failed: 'codeErrFailed',
};
const DECIDE_WORDS: Readonly<Record<DecideProblem, MessageKey>> = {
  expired: 'codeErrAskExpired',
  changed: 'codeErrChanged',
  rejected: 'codeErrRejected',
  default_branch: 'codeErrDefaultBranch',
  no_connection: 'codeErrNoGithub',
  auth: 'codeErrGithubAuth',
  forbidden: 'codeErrGithubForbidden',
  pr_exists: 'codeErrPrExists',
  offline: 'codeErrGithubOffline',
  failed: 'codeErrFailed',
};
/** Problems a new GitHub sign-in can fix: the note offers Connected apps. */
const NEEDS_CONNECT: ReadonlySet<AskProblem | DecideProblem> = new Set(['no_connection', 'auth']);
/** The command the card shows for a push: the program git runs. */
const PUSH_TOOL = 'git push';

const STATUS_WORDS: Readonly<Record<DiffFile['status'], MessageKey>> = {
  added: 'codeStatusAdded',
  deleted: 'codeStatusDeleted',
  modified: 'codeStatusModified',
  renamed: 'codeStatusRenamed',
};

const TIME: Record<Locale, Intl.DateTimeFormat> = {
  ar: new Intl.DateTimeFormat('ar-u-nu-latn', { timeStyle: 'short' }),
  en: new Intl.DateTimeFormat('en-GB', { timeStyle: 'short' }),
};

/** The chat's copy, read when the chat opens and again when a reply ends (its turn may be listed). */
export function useWorktree(bridge: MajarraBridge | null, threadId: string | null, running: boolean) {
  // Kept with the chat it belongs to, so another chat never shows it.
  const [held, setHeld] = useState<{ threadId: string; worktree: Worktree | null } | null>(null);
  useEffect(() => {
    if (running || !bridge || !threadId) return;
    let live = true;
    void getWorktree(bridge, threadId).then((r) => {
      if (live && r.ok) setHeld({ threadId, worktree: r.data });
    });
    return () => {
      live = false;
    };
  }, [bridge, threadId, running]);
  const setWorktree = useCallback((worktree: Worktree | null) => {
    if (threadId) setHeld({ threadId, worktree });
  }, [threadId]);
  return { worktree: held !== null && held.threadId === threadId ? held.worktree : null, setWorktree };
}

/** The header button: only for a chat that has its copy. */
interface CodePanelProps {
  bridge: MajarraBridge;
  threadId: string;
  worktree: Worktree | null;
  onWorktree: (worktree: Worktree | null) => void;
  onClose: () => void;
  /** Opens Connected apps, where GitHub is connected. */
  onOpenConnections?: (() => void) | undefined;
}

type Confirming = 'apply' | 'discard' | null;

export function CodePanel({ bridge, threadId, worktree, onWorktree, onClose, onOpenConnections }: CodePanelProps) {
  const t = useT();
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; tone: 'ok' | 'problem' } | null>(null);
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [connect, setConnect] = useState(false);
  const rootRef = useRef<HTMLElement>(null);

  // The second press's button takes the focus as it appears.
  useEffect(() => {
    if (confirming !== null) rootRef.current?.querySelector<HTMLElement>('[data-confirm]')?.focus();
  }, [confirming]);

  const tell = (key: MessageKey, tone: 'ok' | 'problem', values: Record<string, string> = {}) =>
    setNote({ text: fillTemplate(t(key), values), tone });

  const act = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    setConnect(false);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };

  const start = () =>
    act(async () => {
      const r = await createWorktree(bridge, threadId);
      if (!r.ok) return tell('codeErrFailed', 'problem');
      if (r.data.worktree) onWorktree(r.data.worktree);
      const key = r.data.problem === null ? null : CREATE_WORDS[r.data.problem];
      if (key) tell(key, 'problem');
    });

  return (
    <section ref={rootRef} className="code" aria-labelledby={`${id}-h`}>
      <div className="code-head">
        <h3 id={`${id}-h`} className="code-title">
          {t('codeHeading')}
        </h3>
        <button type="button" className="btn btn-ghost btn-small" onClick={onClose}>
          {t('codeClose')}
        </button>
      </div>
      {worktree === null ? (
        <>
          <p className="code-intro">{t('codeStartIntro')}</p>
          <div className="code-actions">
            <button type="button" className="btn btn-primary" aria-disabled={busy} onClick={() => void start()}>
              {t('codeStartPick')}
            </button>
          </div>
        </>
      ) : (
        <WorktreeBody
          bridge={bridge}
          threadId={threadId}
          worktree={worktree}
          busy={busy}
          confirming={confirming}
          setConfirming={setConfirming}
          act={act}
          tell={tell}
          onWorktree={onWorktree}
          onNeedsConnect={() => setConnect(true)}
        />
      )}
      <p className="code-note" role="status" data-tone={note?.tone}>
        {note?.text ?? ''}
      </p>
      {connect && onOpenConnections && (
        <div className="code-actions">
          <button type="button" className="btn btn-ghost" onClick={onOpenConnections}>
            {t('codeConnectGithub')}
          </button>
        </div>
      )}
    </section>
  );
}

interface BodyProps {
  bridge: MajarraBridge;
  threadId: string;
  worktree: Worktree;
  busy: boolean;
  confirming: Confirming;
  setConfirming: (c: Confirming) => void;
  act: (work: () => Promise<void>) => Promise<void>;
  tell: (key: MessageKey, tone: 'ok' | 'problem', values?: Record<string, string>) => void;
  onWorktree: (worktree: Worktree | null) => void;
  onNeedsConnect: () => void;
}

function WorktreeBody({ bridge, threadId, worktree, busy, confirming, setConfirming, act, tell, onWorktree, onNeedsConnect }: BodyProps) {
  const t = useT();
  const locale = useLocale();
  const id = useId();
  const [runId, setRunId] = useState<string | null>(null);
  const [layout, setLayout] = useState<'unified' | 'split'>('unified');
  const [read, setRead] = useState<{ key: string; diff: WorktreeDiff | 'error' } | null>(null);
  const [message, setMessage] = useState('');
  const target = worktree.targetBranch ?? worktree.baseBranch ?? '';
  // A new reply (a turn listed) or a commit reads the diff again.
  const version = `${worktree.turns[0]?.runId ?? ''}:${worktree.commits}:${worktree.uncommitted}`;
  // The strip draws at most 12 stubs; heights are relative to the biggest of those shown.
  const visibleTurns = worktree.turns.slice(0, 12);
  const maxFiles = Math.max(1, ...visibleTurns.map((turn) => turn.files));

  const key = `${threadId}|${runId ?? ''}|${version}`;
  const diff = read !== null && read.key === key ? read.diff : 'loading';
  useEffect(() => {
    let live = true;
    void getDiff(bridge, threadId, runId).then((r) => {
      if (live) setRead({ key, diff: r.ok ? r.data : 'error' });
    });
    return () => {
      live = false;
    };
  }, [bridge, threadId, runId, key]);

  const commit = (e: FormEvent) => {
    e.preventDefault();
    const text = message.trim();
    if (text === '') return;
    void act(async () => {
      const r = await commitWorktree(bridge, threadId, text);
      if (!r.ok) return tell('codeErrFailed', 'problem');
      if (r.data.worktree) onWorktree(r.data.worktree);
      if (r.data.problem !== null) return tell(COMMIT_WORDS[r.data.problem], 'problem');
      setMessage('');
      tell('codeCommitted', 'ok', { branch: worktree.branch });
    });
  };

  const apply = () =>
    act(async () => {
      setConfirming(null);
      const r = await applyWorktree(bridge, threadId);
      if (!r.ok) return tell('codeErrFailed', 'problem');
      if (r.data.worktree) onWorktree(r.data.worktree);
      if (r.data.problem !== null) return tell(APPLY_WORDS[r.data.problem], 'problem');
      tell('codeApplied', 'ok', { branch: target });
    });

  const discard = () =>
    act(async () => {
      setConfirming(null);
      const r = await discardWorktree(bridge, threadId);
      if (!r.ok || !r.data.removed) return tell('codeErrFailed', 'problem');
      onWorktree(null);
      tell('codeDiscarded', 'ok');
    });

  return (
    <>
      <dl className="code-facts">
        <div>
          <dt>{t('codeRepoLabel')}</dt>
          <dd>
            <bdi dir="auto">{worktree.repoName}</bdi>
          </dd>
        </div>
        <div>
          <dt>{t('codeBranchLabel')}</dt>
          <dd>
            <bdi dir="ltr">{worktree.branch}</bdi>
          </dd>
        </div>
      </dl>
      <p className="code-state">
        {fillTemplate(t('codeUncommitted'), { count: String(worktree.uncommitted) })}
        {' · '}
        {fillTemplate(t('codeCommits'), { count: String(worktree.commits) })}
      </p>

      {/* Local history only: one stub bar per run, its height the files it touched. The select
          below still lists every turn; this strip is a quicker glance at the same source. */}
      {worktree.turns.length > 0 && (
        <div className="code-turns" role="group" aria-label={t('codeTurnsLabel')}>
          {/* The heading is visible: the bars need the words, not just an aria name. */}
          <span className="code-turns-title">{t('codeTurnsLabel')}</span>
          <div className="code-turns-bars">
            {visibleTurns.map((turn) => {
              const label = fillTemplate(t('codeTurn'), {
                time: TIME[locale].format(new Date(turn.createdAt)),
                count: String(turn.files),
              });
              // Height encodes the run's share of the biggest shown run — a count over 12
              // used to clamp flat at the top and hide the difference.
              const share = (12 * turn.files) / maxFiles;
              return (
                <button
                  key={turn.runId}
                  type="button"
                  className="code-turn"
                  aria-pressed={runId === turn.runId}
                  title={label}
                  aria-label={label}
                  onClick={() => setRunId(runId === turn.runId ? null : turn.runId)}
                >
                  <span className="code-turn-bar" aria-hidden="true" style={{ '--files': String(share) } as CSSProperties} />
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="code-controls">
        <label className="code-pick">
          <span>{t('codeShow')}</span>
          <select className="code-select" value={runId ?? ''} onChange={(e) => setRunId(e.target.value === '' ? null : e.target.value)}>
            <option value="">{t('codeAllChanges')}</option>
            {worktree.turns.map((turn) => (
              <option key={turn.runId} value={turn.runId}>
                {fillTemplate(t('codeTurn'), { time: TIME[locale].format(new Date(turn.createdAt)), count: String(turn.files) })}
              </option>
            ))}
          </select>
        </label>
        <div className="code-layout" role="group" aria-label={t('codeViewLabel')}>
          {(['unified', 'split'] as const).map((l) => (
            <button key={l} type="button" className="btn btn-ghost btn-small" aria-pressed={layout === l} onClick={() => setLayout(l)}>
              {t(l === 'unified' ? 'codeUnified' : 'codeSplit')}
            </button>
          ))}
        </div>
      </div>

      <DiffBody diff={diff} layout={layout} />

      <form className="code-commit" onSubmit={commit}>
        <label htmlFor={`${id}-msg`} className="code-commit-label">
          {t('codeCommitLabel')}
        </label>
        <div className="code-commit-row">
          <input
            id={`${id}-msg`}
            className="code-input"
            type="text"
            dir="auto"
            maxLength={2000}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
          <button type="submit" className="btn btn-ghost" aria-disabled={busy || message.trim() === ''}>
            {t('codeCommit')}
          </button>
        </div>
      </form>

      {target !== '' && (
        <>
          {confirming === 'apply' && <p className="code-warn">{fillTemplate(t('codeApplyWarn'), { branch: target })}</p>}
          <div className="code-actions">
            {confirming === 'apply' ? (
              <>
                <button type="button" className="btn btn-primary" data-confirm aria-disabled={busy} onClick={() => void apply()}>
                  {fillTemplate(t('codeApplyConfirm'), { branch: target })}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setConfirming(null)}>
                  {t('codeCancel')}
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-ghost" aria-disabled={busy} onClick={() => !busy && setConfirming('apply')}>
                {fillTemplate(t('codeApply'), { branch: target })}
              </button>
            )}
          </div>
        </>
      )}

      <ShareSection bridge={bridge} threadId={threadId} busy={busy} act={act} tell={tell} onWorktree={onWorktree} onNeedsConnect={onNeedsConnect} />

      {/* Deleting the copy comes last, away from the everyday steps. */}
      {confirming === 'discard' && <p className="code-warn">{t('codeDiscardWarn')}</p>}
      <div className="code-actions code-end">
        {confirming === 'discard' ? (
          <>
            <button type="button" className="btn btn-ghost code-danger" data-confirm aria-disabled={busy} onClick={() => void discard()}>
              {t('codeDiscardConfirm')}
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setConfirming(null)}>
              {t('codeCancel')}
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-ghost" aria-disabled={busy} onClick={() => !busy && setConfirming('discard')}>
            {t('codeDiscard')}
          </button>
        )}
      </div>
    </>
  );
}

interface ShareProps {
  bridge: MajarraBridge;
  threadId: string;
  busy: boolean;
  act: (work: () => Promise<void>) => Promise<void>;
  tell: (key: MessageKey, tone: 'ok' | 'problem', values?: Record<string, string>) => void;
  onWorktree: (worktree: Worktree | null) => void;
  onNeedsConnect: () => void;
}

/**
 * P7-B4: send the chat's branch to GitHub, or open a pull request from it. Main answers what would
 * happen; the approval card shows it and only its Allow does it, once.
 */
function ShareSection({ bridge, threadId, busy, act, tell, onWorktree, onNeedsConnect }: ShareProps) {
  const t = useT();
  const id = useId();
  const [pending, setPending] = useState<ShareAsk | null>(null);
  const [open, setOpen] = useState(false);
  const [prForm, setPrForm] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [pr, setPr] = useState<{ number: number } | null>(null);

  const refused = (problem: AskProblem | DecideProblem, words: MessageKey) => {
    tell(words, 'problem');
    if (NEEDS_CONNECT.has(problem)) onNeedsConnect();
  };

  const askFor = (request: { action: 'push' } | { action: 'pr'; title: string; body: string }) =>
    act(async () => {
      setPending(null);
      const r = await askShare(bridge, threadId, request);
      if (!r.ok) return tell('codeErrFailed', 'problem');
      if (r.data.problem !== null) return refused(r.data.problem, ASK_WORDS[r.data.problem]);
      setPending(r.data.ask);
    });

  const answer = (decision: 'approve' | 'deny') => {
    const shown = pending;
    if (!shown) return;
    void act(async () => {
      setPending(null);
      const r = await decideShare(bridge, threadId, shown.askId, decision);
      if (!r.ok) return tell('codeErrFailed', 'problem');
      if (r.data.worktree) onWorktree(r.data.worktree);
      if (r.data.problem !== null) return refused(r.data.problem, DECIDE_WORDS[r.data.problem]);
      if (r.data.done === 'denied') return tell('codeShareDenied', 'ok');
      if (r.data.done === 'pushed') return tell('codePushed', 'ok', { branch: shown.branch, repo: shown.repo });
      if (r.data.done === 'pr_opened' && r.data.pr) {
        setPr({ number: r.data.pr.number });
        setPrForm(false);
        setTitle('');
        setBody('');
        tell('codePrOpened', 'ok', { number: String(r.data.pr.number) });
      }
    });
  };

  const submitPr = (e: FormEvent) => {
    e.preventDefault();
    const text = title.trim();
    if (text === '' || busy) return;
    void askFor({ action: 'pr', title: text, body });
  };

  if (pending) {
    const details = [
      { label: t('codeShareRepo'), value: pending.repo },
      { label: t('codeShareRemote'), value: pending.remote },
      { label: t('codeShareBranch'), value: pending.branch },
      ...(pending.action === 'pr' && pending.base !== null ? [{ label: t('codeShareInto'), value: pending.base }] : []),
    ];
    const command =
      pending.action === 'push'
        ? `${PUSH_TOOL} ${pending.remote} ${pending.branch}:${pending.branch}`
        : `${pending.repo}: ${pending.branch} -> ${pending.base ?? ''}\n${pending.title ?? ''}`;
    return (
      <div className="code-share">
        <ApprovalCard
          key={pending.askId}
          title={t(pending.action === 'push' ? 'codePushCardTitle' : 'codePrCardTitle')}
          tool={pending.action === 'push' ? PUSH_TOOL : t('codePrTool')}
          command={command}
          risk={null}
          details={details}
          busy={busy}
          onApprove={() => answer('approve')}
          onDeny={() => answer('deny')}
        />
      </div>
    );
  }

  return (
    // Folded until wanted: most chats commit and bring the work in without GitHub.
    <details className="code-share code-share-fold" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="code-share-title">{t('codeShareHeading')}</summary>
      <p className="code-quiet">{t('codeShareIntro')}</p>
      <div className="code-actions">
        <button type="button" className="btn btn-ghost" aria-disabled={busy} onClick={() => void askFor({ action: 'push' })}>
          {t('codePush')}
        </button>
        <button type="button" className="btn btn-ghost" aria-expanded={prForm} onClick={() => setPrForm((v) => !v)}>
          {t('codePrStart')}
        </button>
        {pr && (
          <button type="button" className="btn btn-ghost" onClick={() => void openPullRequest(bridge, threadId)}>
            {t('codePrView')}
          </button>
        )}
      </div>
      {prForm && (
        <form className="code-commit" onSubmit={submitPr}>
          <label htmlFor={`${id}-title`} className="code-commit-label">
            {t('codePrTitle')}
          </label>
          <input
            id={`${id}-title`}
            className="code-input"
            type="text"
            dir="auto"
            maxLength={256}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <label htmlFor={`${id}-body`} className="code-commit-label">
            {t('codePrBody')}
          </label>
          <textarea id={`${id}-body`} className="code-input code-textarea" dir="auto" rows={3} maxLength={10000} value={body} onChange={(e) => setBody(e.target.value)} />
          <div className="code-actions">
            <button type="submit" className="btn btn-ghost" aria-disabled={busy || title.trim() === ''}>
              {t('codePrAsk')}
            </button>
          </div>
        </form>
      )}
    </details>
  );
}

function DiffBody({ diff, layout }: { diff: WorktreeDiff | 'loading' | 'error'; layout: 'unified' | 'split' }) {
  const t = useT();
  if (diff === 'loading') return <p className="code-quiet">{t('codeLoading')}</p>;
  if (diff === 'error' || diff.problem === 'failed') return <p className="code-quiet">{t('codeDiffFailed')}</p>;
  if (diff.problem === 'gone') return <p className="code-quiet">{t('codeDiffGone')}</p>;
  if (diff.files.length === 0) return <p className="code-quiet">{t('codeNoChanges')}</p>;
  return (
    <div className="diff" dir="ltr" data-layout={layout}>
      {diff.files.map((file) => (
        <FileDiff key={`${file.oldPath ?? ''}>${file.path}`} file={file} layout={layout} />
      ))}
      {diff.truncated && (
        <p className="code-quiet" dir="auto">
          {t('codeTruncated')}
        </p>
      )}
    </div>
  );
}

function FileDiff({ file, layout }: { file: DiffFile; layout: 'unified' | 'split' }) {
  const t = useT();
  const status = fillTemplate(t(STATUS_WORDS[file.status]), { old: file.oldPath ?? '' });
  return (
    <details className="diff-file" open data-status={file.status}>
      <summary className="diff-file-head">
        <span className="diff-path">{file.path}</span>
        <span className="diff-status" dir="auto">
          {status}
        </span>
      </summary>
      {file.binary ? (
        <p className="code-quiet" dir="auto">
          {t('codeBinary')}
        </p>
      ) : (
        <div className="diff-scroll">
          <table className="diff-table">
            <tbody>
              {file.hunks.map((hunk, h) => [
                <tr key={`h${h}`} className="diff-hunk">
                  <td colSpan={layout === 'split' ? 6 : 4}>{hunk.header}</td>
                </tr>,
                ...(layout === 'split'
                  ? splitRows(hunk.lines).map((row, i) => (
                      <tr key={`${h}-${i}`}>
                        <Cells line={row.left} side="old" />
                        <Cells line={row.right} side="new" />
                      </tr>
                    ))
                  : hunk.lines.map((line, i) => (
                      <tr key={`${h}-${i}`} data-kind={line.kind}>
                        <td className="diff-no">{line.oldNo ?? ''}</td>
                        <td className="diff-no">{line.newNo ?? ''}</td>
                        <Mark kind={line.kind} />
                        <td className="diff-text">{line.text}</td>
                      </tr>
                    ))),
              ])}
            </tbody>
          </table>
        </div>
      )}
    </details>
  );
}

function Mark({ kind }: { kind: DiffLine['kind'] }) {
  const t = useT();
  return (
    <td className="diff-mark" data-kind={kind} aria-hidden={kind === 'context' ? true : undefined}>
      {kind === 'add' ? '+' : kind === 'del' ? '-' : ' '}
      {kind !== 'context' && <span className="sr-only">{t(kind === 'add' ? 'codeLineAdded' : 'codeLineRemoved')}</span>}
    </td>
  );
}

/** One side of a split row: a context line shows on both, a change on its own side only. */
function Cells({ line, side }: { line: DiffLine | null; side: 'old' | 'new' }) {
  if (!line) return <td className="diff-no" colSpan={3} data-kind="empty" />;
  const kind = line.kind;
  return (
    <>
      <td className="diff-no" data-kind={kind}>
        {(side === 'old' ? line.oldNo : line.newNo) ?? ''}
      </td>
      <Mark kind={kind} />
      <td className="diff-text" data-kind={kind}>
        {line.text}
      </td>
    </>
  );
}
