import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { splitRows, type DiffFile, type DiffLine, type WorktreeDiff } from './api';

/** Files beyond this many start folded: the list of what changed comes first, then the lines. */
const OPEN_FILES = 6;

const STATUS_WORDS: Readonly<Record<DiffFile['status'], MessageKey>> = {
  added: 'codeStatusAdded',
  deleted: 'codeStatusDeleted',
  modified: 'codeStatusModified',
  renamed: 'codeStatusRenamed',
};

/** What changed, file by file: a line that says it, and the changed lines under it. */
export function DiffView({ diff, layout }: { diff: WorktreeDiff | 'loading' | 'error'; layout: 'unified' | 'split' }) {
  const t = useT();
  if (diff === 'loading') return <p className="code-quiet">{t('codeLoading')}</p>;
  if (diff === 'error' || diff.problem === 'failed') return <p className="code-quiet">{t('codeDiffFailed')}</p>;
  if (diff.problem === 'gone') return <p className="code-quiet">{t('codeDiffGone')}</p>;
  if (diff.files.length === 0) return <p className="code-quiet">{t('codeNoChanges')}</p>;
  const open = diff.files.length <= OPEN_FILES;
  return (
    <div className="diff" data-layout={layout}>
      {diff.files.map((file) => (
        <FileDiff key={`${file.oldPath ?? ''}>${file.path}`} file={file} layout={layout} open={open} />
      ))}
      {diff.truncated && (
        <p className="code-quiet" dir="auto">
          {t('codeTruncated')}
        </p>
      )}
    </div>
  );
}

function FileDiff({ file, layout, open }: { file: DiffFile; layout: 'unified' | 'split'; open: boolean }) {
  const t = useT();
  const lines = file.hunks.flatMap((hunk) => hunk.lines);
  const count = (kind: DiffLine['kind']) => lines.filter((line) => line.kind === kind).length;
  // An added file's lines are all added: its status says that already.
  const counted = !file.binary && (file.status === 'modified' || file.status === 'renamed');
  const says = [
    fillTemplate(t(STATUS_WORDS[file.status]), { old: file.oldPath ?? '' }),
    ...(counted && count('add') > 0 ? [fillTemplate(t('codeCountAdded'), { count: String(count('add')) })] : []),
    ...(counted && count('del') > 0 ? [fillTemplate(t('codeCountRemoved'), { count: String(count('del')) })] : []),
  ];
  return (
    <details className="diff-file" open={open} data-status={file.status}>
      <summary className="diff-file-head">
        <LineIcon name="chevron" size={14} className="code-chevron" />
        <span className="diff-path" translate="no">
          {file.path}
        </span>
        <span className="diff-status" dir="auto">
          {says.join(', ')}
        </span>
      </summary>
      {file.binary ? (
        <p className="code-quiet" dir="auto">
          {t('codeBinary')}
        </p>
      ) : (
        <div className="diff-scroll" tabIndex={0} role="group" aria-label={file.path}>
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
