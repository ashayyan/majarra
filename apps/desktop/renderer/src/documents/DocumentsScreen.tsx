import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { DOCUMENT_TEXT_MAX, DOCUMENT_TITLE_MAX, type DeliveredDocumentView, type MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { formatDay } from './day';
import {
  discardDocument,
  editProblems,
  fromEdit,
  getDocument,
  keepDocument,
  listDocuments,
  toEdit,
  type DocumentEdit,
  type EditBlock,
  type EditSlide,
  type EditProblem,
} from './api';

/**
 * P12-O3b: what the bots delivered (Word files, slide decks, PDFs), to read and edit before keeping.
 * The list is one row a file; an open file reads as the page it is, every part editable in place.
 * Keep writes the person's words over the file; Discard deletes it. Edits change the file only: no
 * message goes to the bot, so nothing typed here can steer it.
 */

const FORMAT_KEY: Readonly<Record<DeliveredDocumentView['format'], MessageKey>> = { docx: 'docFormatDocx', pptx: 'docFormatPptx', pdf: 'docFormatPdf' };
const PROBLEM_KEY: Readonly<Record<EditProblem, MessageKey>> = { titleBlank: 'docTitleBlank', partBlank: 'docPartBlank', tooLong: 'docTooLong' };
const KIND_KEY: Readonly<Record<EditBlock['kind'], MessageKey>> = { heading: 'docHeading', paragraph: 'docParagraph', bullets: 'docBullets' };

type Open = { document: DeliveredDocumentView; edit: DocumentEdit };

export function DocumentsScreen({ bridge, onClose }: { bridge: MajarraBridge; onClose: () => void }) {
  const t = useT();
  const ids = { title: useId(), note: useId(), problems: useId() };
  const heading = useRef<HTMLHeadingElement>(null);
  const alive = useRef(true);
  // null until the first answer; 'failed' when it could not be read.
  const [list, setList] = useState<DeliveredDocumentView[] | 'failed' | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const reload = async () => {
    const r = await listDocuments(bridge);
    if (!alive.current) return;
    setList(r.ok ? r.documents : 'failed');
  };

  useEffect(() => {
    alive.current = true;
    heading.current?.focus();
    void listDocuments(bridge).then((r) => {
      if (!alive.current) return;
      setList(r.ok ? r.documents : 'failed');
    });
    return () => {
      alive.current = false;
    };
  }, [bridge]);

  const openId = open?.document.id ?? null;
  useEffect(() => {
    heading.current?.focus();
  }, [openId]);

  const back = () => {
    if (!open) {
      onClose();
      return;
    }
    setOpen(null);
    setNote(null);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    back();
  };

  const review = async (doc: DeliveredDocumentView) => {
    setNote(null);
    const r = await getDocument(bridge, doc.id);
    if (!alive.current) return;
    if (!r.ok) {
      setNote(t(r.code === 'NOT_FOUND' ? 'docGone' : 'docLoadFailed'));
      if (r.code === 'NOT_FOUND') void reload();
      return;
    }
    setTried(false);
    setConfirmDiscard(false);
    setOpen({ document: r.document, edit: toEdit(r.words) });
  };

  const change = (next: (e: DocumentEdit) => DocumentEdit) => {
    setOpen((o) => (o === null ? o : { ...o, edit: next(o.edit) }));
    setConfirmDiscard(false);
    setNote(null);
  };

  const setBlock = (index: number, block: EditBlock) =>
    change((x) => (x.blocks ? { ...x, blocks: x.blocks.map((b, i) => (i === index ? block : b)) } : x));
  const setSlide = (index: number, slide: EditSlide) =>
    change((x) => (x.slides ? { ...x, slides: x.slides.map((s, i) => (i === index ? slide : s)) } : x));

  const problems = open ? editProblems(open.edit) : [];
  const shown = tried ? problems : [];

  const keep = async () => {
    if (!open || busy) return;
    setTried(true);
    if (problems.length > 0) return;
    setBusy(true);
    const r = await keepDocument(bridge, open.document.id, fromEdit(open.edit));
    if (!alive.current) return;
    setBusy(false);
    if (r.ok) {
      setOpen(null);
      setNote(fillTemplate(t('docKept'), { name: r.document.name }));
      void reload();
      return;
    }
    setNote(t(r.code === 'pdf_latin' ? 'docPdfLatin' : r.code === 'NOT_FOUND' ? 'docGone' : 'docKeepFailed'));
  };

  const discard = async () => {
    if (!open || busy) return;
    if (!confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    setBusy(true);
    const name = open.document.name;
    const r = await discardDocument(bridge, open.document.id);
    if (!alive.current) return;
    setBusy(false);
    setConfirmDiscard(false);
    if (r.ok || r.code === 'NOT_FOUND') {
      setOpen(null);
      setNote(fillTemplate(t('docDiscarded'), { name }));
      void reload();
      return;
    }
    setNote(t('docDiscardFailed'));
  };

  const state = (doc: DeliveredDocumentView) => `${t(FORMAT_KEY[doc.format])}, ${t(doc.kept ? 'docStateKept' : 'docStateNew')}`;

  const head = (
    <header className="view-head documents-head">
      <div>
        <h2 id={ids.title} ref={heading} tabIndex={-1}>
          {open ? <bdi>{open.document.name}</bdi> : t('docTitle')}
        </h2>
        <p>{open ? state(open.document) : t('docIntro')}</p>
      </div>
      <button type="button" className="btn btn-quiet documents-back" onClick={back} aria-keyshortcuts="Escape">
        <LineIcon name="chevron" className="documents-back-mark" />
        {t(open ? 'docBackToList' : 'connBack')}
      </button>
    </header>
  );

  const status = (
    <p role="status" className="documents-note">
      {note}
    </p>
  );

  if (open) {
    const { document: doc, edit } = open;
    const lists = edit.slides !== undefined || edit.blocks?.some((b) => b.kind === 'bullets');
    return (
      <section className="view documents-screen" aria-labelledby={ids.title} onKeyDown={onKeyDown}>
        {head}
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
            {t('docEditsStay')} {lists && t('docOnePerLine')}
          </p>
          <div className="documents-page">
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
                  const value = block.kind === 'bullets' ? block.lines : block.text;
                  const blank = tried && value.trim() === '';
                  const field = {
                    'aria-label': `${kind} ${String(index + 1)}`,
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
            {status}
            <div className="documents-actions">
              <button type="submit" className="btn btn-primary" aria-disabled={busy} aria-describedby={shown.length > 0 ? ids.problems : undefined}>
                {busy ? t('docKeeping') : t('docKeep')}
              </button>
              <button
                type="button"
                className={confirmDiscard ? 'btn btn-bad-fill' : 'btn btn-quiet btn-bad'}
                aria-disabled={busy}
                onClick={() => void discard()}
              >
                {confirmDiscard ? fillTemplate(t('docDiscardConfirm'), { name: doc.name }) : t('docDiscard')}
              </button>
            </div>
          </div>
        </form>
      </section>
    );
  }

  return (
    <section className="view documents-screen" aria-labelledby={ids.title} onKeyDown={onKeyDown}>
      {head}
      {status}
      {list === null && (
        <p role="status" className="documents-quiet">
          {t('docLoading')}
        </p>
      )}
      {list === 'failed' && (
        <div className="documents-failed" role="alert">
          <p>{t('docLoadFailed')}</p>
          <button type="button" className="btn" onClick={() => void reload()}>
            {t('docTryAgain')}
          </button>
        </div>
      )}
      {Array.isArray(list) && list.length === 0 && (
        <div className="documents-none">
          <LineIcon name="file" size={24} className="empty-mark" />
          <p>{t('docNone')}</p>
        </div>
      )}
      {Array.isArray(list) && list.length > 0 && (
        <ul className="rows documents-list" aria-label={t('docListLabel')}>
          {list.map((doc) => (
            <li key={doc.id}>
              <button type="button" className="row" onClick={() => void review(doc)}>
                <LineIcon name="file" />
                <span className="row-text">
                  <bdi>{doc.name}</bdi>{' '}
                  <small>{state(doc)}</small>
                </span>{' '}
                <time className="row-end" dateTime={doc.at}>
                  {formatDay(doc.at)}
                </time>
                <LineIcon name="chevron" size={16} className="documents-go" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Lines a list's box starts with, where the browser cannot size it to its words. */
const rowsOf = (lines: string): number => Math.min(8, lines.split('\n').length + 1);
