import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { DOCUMENT_TEXT_MAX, DOCUMENT_TITLE_MAX, type DeliveredDocumentView, type MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { LoadError } from '../states/Blocks';
import { ViewHead } from '../states/ViewHead';
import { discardDocument, editProblems, fromEdit, getDocument, keepDocument, PICTURE_TEXT_MAX, previewDocument, TABLE_CELL_MAX, TABLE_HEAD_MAX, toEdit, type DocumentEdit, type EditBlock, type EditProblem, type EditSlide } from './api';

const FORMAT_KEY: Readonly<Record<DeliveredDocumentView['format'], MessageKey>> = { docx: 'docFormatDocx', pptx: 'docFormatPptx', pdf: 'docFormatPdf' };
const PROBLEM_KEY: Readonly<Record<EditProblem, MessageKey>> = { titleBlank: 'docTitleBlank', partBlank: 'docPartBlank', tooLong: 'docTooLong' };
const KIND_KEY: Readonly<Record<EditBlock['kind'], MessageKey>> = { heading: 'docHeading', paragraph: 'docParagraph', bullets: 'docBullets', table: 'docTable', image: 'docPicture' };

type Open = { document: DeliveredDocumentView; edit: DocumentEdit };

export interface DocumentReviewProps {
  bridge: MajarraBridge;
  id: string;
  /** Back to the list, with a line about what was done. */
  onBack: (said?: string) => void;
}

/**
 * P12-O3b: a document a bot delivered (a Word file, a slide deck, a PDF), read as the page it is with
 * every part editable in place. Keep writes the person's words over the file; Discard deletes it.
 * Edits change the file only: no message goes to the bot, so nothing typed here can steer it.
 */
export function DocumentReview({ bridge, id, onBack }: DocumentReviewProps) {
  const t = useT();
  const ids = { title: useId(), note: useId(), problems: useId() };
  const heading = useRef<HTMLHeadingElement>(null);
  const [open, setOpen] = useState<Open | 'failed' | 'gone' | null>(null);
  const [tries, setTries] = useState(0);
  const [tried, setTried] = useState(false);
  const [edited, setEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<'discard' | 'leave' | null>(null);
  const [pages, setPages] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void getDocument(bridge, id).then((r) => {
      if (live) setOpen(r.ok ? { document: r.document, edit: toEdit(r.words) } : r.code === 'NOT_FOUND' ? 'gone' : 'failed');
    });
    return () => {
      live = false;
    };
  }, [bridge, id, tries]);
  const ready = open !== null && typeof open === 'object';
  useEffect(() => heading.current?.focus(), [ready]);

  const back = () => {
    if (!edited || asking === 'leave') return onBack();
    setAsking('leave');
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    if (asking) setAsking(null);
    else back();
  };
  if (!ready) {
    return (
      <section className="view documents-screen" aria-labelledby={ids.title} onKeyDown={onKeyDown}>
        <ViewHead titleId={ids.title} title={t('docTitle')} headingRef={heading} onBack={back} back={t('libraryTitle')} />
        {open === null ? (
          <p role="status" className="documents-quiet">
            {t('docLoading')}
          </p>
        ) : open === 'gone' ? (
          <p role="alert" className="documents-quiet">
            {t('docGone')}
          </p>
        ) : (
          <LoadError
            onRetry={() => {
              setOpen(null);
              setTries(tries + 1);
            }}
          >
            {t('docLoadFailed')}
          </LoadError>
        )}
      </section>
    );
  }
  const { document: doc, edit } = open;

  const change = (next: (e: DocumentEdit) => DocumentEdit) => {
    setOpen({ document: doc, edit: next(edit) });
    setEdited(true);
    setAsking(null);
    setNote(null);
  };
  const setBlock = (index: number, block: EditBlock) => change((x) => (x.blocks ? { ...x, blocks: x.blocks.map((b, i) => (i === index ? block : b)) } : x));
  const setSlide = (index: number, slide: EditSlide) => change((x) => (x.slides ? { ...x, slides: x.slides.map((s, i) => (i === index ? slide : s)) } : x));

  const problems = editProblems(edit);
  const shown = tried ? problems : [];
  /** Nothing goes to main while a part is empty or too long: that part says so. */
  const stopped = () => {
    setTried(true);
    return problems.length > 0;
  };
  const failed = (code: string) => setNote(t(code === 'pdf_latin' ? 'docPdfLatin' : code === 'NOT_FOUND' ? 'docGone' : 'docKeepFailed'));

  const keep = async () => {
    if (busy || stopped()) return;
    setBusy(true);
    const r = await keepDocument(bridge, doc.id, fromEdit(edit));
    setBusy(false);
    if (r.ok) onBack(fillTemplate(t('docKept'), { name: r.document.name }));
    else failed(r.code);
  };
  const see = async () => {
    if (pages !== null) return setPages(null);
    if (busy || stopped()) return;
    setBusy(true);
    const r = await previewDocument(bridge, doc.id, fromEdit(edit));
    setBusy(false);
    if (r.ok) setPages(r.url);
    else failed(r.code);
  };
  const discard = async () => {
    if (busy) return;
    if (asking !== 'discard') return setAsking('discard');
    setBusy(true);
    const r = await discardDocument(bridge, doc.id);
    setBusy(false);
    setAsking(null);
    if (r.ok || r.code === 'NOT_FOUND') onBack(fillTemplate(t('docDiscarded'), { name: doc.name }));
    else setNote(t('docDiscardFailed'));
  };
  const lists = edit.slides !== undefined || edit.blocks?.some((b) => b.kind === 'bullets');

  return (
    <section className="view documents-screen" aria-labelledby={ids.title} onKeyDown={onKeyDown}>
      <ViewHead
        titleId={ids.title}
        title={<bdi>{doc.name}</bdi>}
        intro={`${t(FORMAT_KEY[doc.format])}, ${t(doc.kept ? 'docStateKept' : 'docStateNew')}`}
        headingRef={heading}
        onBack={back}
        back={t('libraryTitle')}
      />
      <form
        className="documents-form"
        noValidate
        aria-label={fillTemplate(t('docReviewing'), { name: doc.name })}
        onSubmit={(e) => {
          e.preventDefault();
          void keep();
        }}
      >
        <p id={ids.note} className="documents-how">
          {pages === null ? t('docEditsStay') : t('docPagesHow')} {pages === null && lists && t('docOnePerLine')}
        </p>
        {pages !== null && <iframe className="documents-pages" src={pages} title={fillTemplate(t('docPagesOf'), { name: doc.name })} />}
        <div className="documents-page" hidden={pages !== null}>
          <input
            className="documents-words documents-page-title"
            aria-label={t('docDocTitle')}
            placeholder={t('docDocTitle')}
            dir="auto"
            maxLength={DOCUMENT_TITLE_MAX}
            value={edit.title}
            aria-invalid={shown.includes('titleBlank') || undefined}
            aria-describedby={shown.includes('titleBlank') ? ids.problems : undefined}
            onChange={(e) => {
              const title = e.target.value;
              change((x) => ({ ...x, title }));
            }}
          />
          {edit.blocks && (
            <ol className="documents-parts" aria-label={t('docParts')}>
              {edit.blocks.map((block, index) => {
                const kind = t(KIND_KEY[block.kind]);
                const label = `${kind} ${String(index + 1)}`;
                if (block.kind === 'table') {
                  return (
                    <li key={index} data-kind="table">
                      <TableWords label={label} block={block} onChange={(next) => setBlock(index, next)} />
                    </li>
                  );
                }
                if (block.kind === 'image') {
                  return (
                    <li key={index} data-kind="image">
                      <PictureWords label={label} picture={block} blank={tried && block.alt.trim() === ''} problems={ids.problems} onChange={(alt) => setBlock(index, { ...block, alt })} />
                    </li>
                  );
                }
                const value = block.kind === 'bullets' ? block.lines : block.text;
                const blank = tried && value.trim() === '';
                const field = {
                  'aria-label': label,
                  placeholder: kind,
                  dir: 'auto',
                  value,
                  'aria-invalid': blank || undefined,
                  'aria-describedby': blank ? ids.problems : block.kind === 'bullets' ? ids.note : undefined,
                } as const;
                return (
                  <li key={index} data-kind={block.kind}>
                    {block.kind === 'heading' ? (
                      <input
                        {...field}
                        className="documents-words documents-page-heading"
                        maxLength={DOCUMENT_TITLE_MAX}
                        onChange={(e) => {
                          setBlock(index, { ...block, text: e.target.value });
                        }}
                      />
                    ) : (
                      <textarea
                        {...field}
                        className="documents-words"
                        rows={block.kind === 'bullets' ? rowsOf(block.lines) : 3}
                        maxLength={block.kind === 'bullets' ? undefined : DOCUMENT_TEXT_MAX}
                        onChange={(e) => {
                          const text = e.target.value;
                          setBlock(index, block.kind === 'bullets' ? { kind: 'bullets', lines: text } : { kind: 'paragraph', text });
                        }}
                      />
                    )}
                  </li>
                );
              })}
            </ol>
          )}
          {edit.slides && (
            <ol className="documents-parts documents-slides" aria-label={t('docSlides')}>
              {edit.slides.map((slide, index) => {
                const n = String(index + 1);
                const blank = tried && slide.title.trim() === '';
                return (
                  <li key={index}>
                    <span className="documents-slide-number" aria-hidden="true">
                      {n}
                    </span>
                    <input
                      className="documents-words documents-page-heading"
                      aria-label={fillTemplate(t('docSlideTitle'), { n })}
                      placeholder={t('docDocTitle')}
                      dir="auto"
                      maxLength={DOCUMENT_TITLE_MAX}
                      value={slide.title}
                      aria-invalid={blank || undefined}
                      aria-describedby={blank ? ids.problems : undefined}
                      onChange={(e) => {
                        setSlide(index, { ...slide, title: e.target.value });
                      }}
                    />
                    <textarea
                      className="documents-words"
                      aria-label={fillTemplate(t('docSlideBullets'), { n })}
                      placeholder={t('docPoints')}
                      aria-describedby={ids.note}
                      dir="auto"
                      rows={rowsOf(slide.lines)}
                      value={slide.lines}
                      onChange={(e) => {
                        setSlide(index, { ...slide, lines: e.target.value });
                      }}
                    />
                    {slide.image && (
                      <PictureWords
                        label={fillTemplate(t('docSlidePicture'), { n })}
                        picture={slide.image}
                        blank={tried && slide.image.alt.trim() === ''}
                        problems={ids.problems}
                        onChange={(alt) => slide.image && setSlide(index, { ...slide, image: { ...slide.image, alt } })}
                      />
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </div>
        <div className="documents-foot">
          {shown.length > 0 && (
            <ul id={ids.problems} className="documents-problems" role="alert">
              {shown.map((p) => (
                <li key={p} className="field-error">
                  {t(PROBLEM_KEY[p])}
                </li>
              ))}
            </ul>
          )}
          <p role="status" className="documents-note">
            {asking === 'leave' ? t('docLeaveAsk') : note}
          </p>
          <div className="documents-actions">
            <button type="submit" className="btn btn-primary" aria-disabled={busy} aria-describedby={shown.length > 0 ? ids.problems : undefined}>
              {busy ? t('docKeeping') : t('docKeep')}
            </button>
            <button type="button" className="btn" aria-disabled={busy} onClick={() => void see()}>
              {t(pages === null ? 'docPages' : 'docPagesBack')}
            </button>
            {asking === 'leave' ? (
              <button type="button" className="btn btn-quiet btn-bad" onClick={() => onBack()}>
                {t('docLeave')}
              </button>
            ) : (
              <button type="button" className={asking === 'discard' ? 'btn btn-bad-fill' : 'btn btn-quiet btn-bad'} aria-disabled={busy} onClick={() => void discard()}>
                {asking === 'discard' ? fillTemplate(t('docDiscardConfirm'), { name: doc.name }) : t('docDiscard')}
              </button>
            )}
          </div>
        </div>
      </form>
    </section>
  );
}

/** Lines a list's box starts with, where the browser cannot size it to its words. */
const rowsOf = (lines: string): number => Math.min(8, lines.split('\n').length + 1);

/** A table of the document: every cell can be written in where it stands. */
function TableWords({ label, block, onChange }: { label: string; block: EditBlock & { kind: 'table' }; onChange: (block: EditBlock) => void }) {
  const t = useT();
  const cell = (row: number, col: number, value: string, max: number, write: (value: string) => void) => (
    <input className="documents-words" aria-label={fillTemplate(t('docTableCell'), { row: String(row), col: String(col) })} dir="auto" maxLength={max} value={value} onChange={(e) => write(e.target.value)} />
  );
  const put = (list: readonly string[], at: number, value: string) => Array.from({ length: Math.max(list.length, at + 1) }, (_, i) => (i === at ? value : (list[i] ?? '')));
  return (
    <div className="documents-table" role="group" aria-label={label}>
      <table>
        <thead>
          <tr>
            {block.header.map((words, c) => (
              <th key={c} scope="col">
                {cell(1, c + 1, words, TABLE_HEAD_MAX, (value) => onChange({ ...block, header: put(block.header, c, value) }))}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((row, r) => (
            <tr key={r}>
              {block.header.map((_, c) => (
                <td key={c}>{cell(r + 2, c + 1, row[c] ?? '', TABLE_CELL_MAX, (value) => onChange({ ...block, rows: block.rows.map((x, i) => (i === r ? put(x, c, value) : x)) }))}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A picture in the document: which file it is, and the words that stand for it. */
function PictureWords({ label, picture, blank, problems, onChange }: { label: string; picture: { path: string; alt: string }; blank: boolean; problems: string; onChange: (alt: string) => void }) {
  return (
    <div className="documents-picture">
      <LineIcon name="image" />
      <bdi>{picture.path.split(/[\\/]/).at(-1)}</bdi>
      <input className="documents-words" aria-label={label} dir="auto" maxLength={PICTURE_TEXT_MAX} value={picture.alt} aria-invalid={blank || undefined} aria-describedby={blank ? problems : undefined} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}
