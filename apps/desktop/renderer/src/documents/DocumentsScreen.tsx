import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { DOCUMENT_TEXT_MAX, DOCUMENT_TITLE_MAX, type DeliveredDocumentView, type MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { PixelIcon } from '../sprites';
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
 * Keep writes the person's words over the file; Discard deletes it. Edits change the file only: no
 * message goes to the bot, so nothing typed here can steer it.
 */

const FORMAT_KEY: Readonly<Record<DeliveredDocumentView['format'], MessageKey>> = { docx: 'docFormatDocx', pptx: 'docFormatPptx', pdf: 'docFormatPdf' };
const PROBLEM_KEY: Readonly<Record<EditProblem, MessageKey>> = { titleBlank: 'docTitleBlank', partBlank: 'docPartBlank', tooLong: 'docTooLong' };
const KIND_KEY: Readonly<Record<EditBlock['kind'], MessageKey>> = { heading: 'docHeading', paragraph: 'docParagraph', bullets: 'docBullets' };

type Open = { document: DeliveredDocumentView; edit: DocumentEdit };

export function DocumentsScreen({ bridge, onClose }: { bridge: MajarraBridge; onClose: () => void }) {
  const t = useT();
  const ids = { title: useId(), note: useId(), docTitle: useId(), problems: useId() };
  const heading = useRef<HTMLHeadingElement>(null);
  const alive = useRef(true);
  const [list, setList] = useState<DeliveredDocumentView[] | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const reload = async () => {
    const r = await listDocuments(bridge);
    if (!alive.current) return;
    setList(r.ok ? r.documents : []);
    if (!r.ok) setNote(t('docLoadFailed'));
  };

  useEffect(() => {
    alive.current = true;
    heading.current?.focus();
    void listDocuments(bridge).then((r) => {
      if (!alive.current) return;
      setList(r.ok ? r.documents : []);
      if (!r.ok) setNote(t('docLoadFailed'));
    });
    return () => {
      alive.current = false;
    };
  }, [bridge, t]);

  const openId = open?.document.id ?? null;
  useEffect(() => {
    heading.current?.focus();
  }, [openId]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    if (open) {
      setOpen(null);
      setNote(null);
    } else onClose();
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

  const head = (
    <header className="connections-head">
      <div className="connections-head-words">
        <h2 id={ids.title} className="connections-title" ref={heading} tabIndex={-1}>
          {t('docTitle')}
        </h2>
        <p className="sand small">{t('docIntro')}</p>
      </div>
      <button type="button" className="btn btn-ghost connections-back" onClick={onClose} aria-keyshortcuts="Escape">
        <PixelIcon name="chevron" scale={2} className="connections-back-mark" />
        {t('connBack')}
      </button>
    </header>
  );

  const status = (
    <p id={ids.note} role="status" className="documents-note">
      {note}
    </p>
  );

  if (open) {
    const { document: doc, edit } = open;
    return (
      <section className="connections documents-screen" aria-labelledby={ids.title} onKeyDown={onKeyDown}>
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
          <p className="sand small">
            <bdi>{doc.name}</bdi> · {t(FORMAT_KEY[doc.format])}
          </p>
          <div className="bot-field">
            <label htmlFor={ids.docTitle} className="field-label">
              {t('docDocTitle')}
            </label>
            <input
              id={ids.docTitle}
              className="bot-input"
              dir="auto"
              maxLength={DOCUMENT_TITLE_MAX}
              value={edit.title}
              aria-invalid={shown.includes('titleBlank') || undefined}
              onChange={(e) => {
                const title = e.target.value;
                change((x) => ({ ...x, title }));
              }}
            />
          </div>
          {edit.blocks && (
            <ol className="documents-parts" aria-label={t('docParts')}>
              {edit.blocks.map((block, index) => {
                const label = `${t(KIND_KEY[block.kind])} ${String(index + 1)}`;
                return (
                  <li key={index} className="bot-field">
                    {block.kind === 'heading' ? (
                      <label className="documents-part">
                        <span className="field-label">{label}</span>
                        <input
                          className="bot-input"
                          dir="auto"
                          maxLength={DOCUMENT_TITLE_MAX}
                          value={block.text}
                          onChange={(e) => {
                            setBlock(index, { ...block, text: e.target.value });
                          }}
                        />
                      </label>
                    ) : (
                      <label className="documents-part">
                        <span className="field-label">{label}</span>
                        <textarea
                          className="bot-input bot-role"
                          dir="auto"
                          rows={block.kind === 'bullets' ? Math.min(8, block.lines.split('\n').length + 1) : 4}
                          maxLength={block.kind === 'bullets' ? undefined : DOCUMENT_TEXT_MAX}
                          value={block.kind === 'bullets' ? block.lines : block.text}
                          onChange={(e) => {
                            const value = e.target.value;
                            const next: EditBlock = block.kind === 'bullets' ? { kind: 'bullets', lines: value } : { kind: 'paragraph', text: value };
                            setBlock(index, next);
                          }}
                        />
                      </label>
                    )}
                    {block.kind === 'bullets' && <span className="field-hint">{t('docOnePerLine')}</span>}
                  </li>
                );
              })}
            </ol>
          )}
          {edit.slides && (
            <ol className="documents-parts" aria-label={t('docSlides')}>
              {edit.slides.map((slide, index) => {
                const n = String(index + 1);
                return (
                  <li key={index} className="bot-field">
                    <label className="documents-part">
                      <span className="field-label">{fillTemplate(t('docSlideTitle'), { n })}</span>
                      <input
                        className="bot-input"
                        dir="auto"
                        maxLength={DOCUMENT_TITLE_MAX}
                        value={slide.title}
                        onChange={(e) => {
                          setSlide(index, { ...slide, title: e.target.value });
                        }}
                      />
                    </label>
                    <label className="documents-part">
                      <span className="field-label">{fillTemplate(t('docSlideBullets'), { n })}</span>
                      <textarea
                        className="bot-input"
                        dir="auto"
                        rows={Math.min(8, slide.lines.split('\n').length + 1)}
                        value={slide.lines}
                        onChange={(e) => {
                          setSlide(index, { ...slide, lines: e.target.value });
                        }}
                      />
                    </label>
                    <span className="field-hint">{t('docOnePerLine')}</span>
                  </li>
                );
              })}
            </ol>
          )}
          <p className="field-hint">{t('docEditsStay')}</p>
          {shown.length > 0 && (
            <ul id={ids.problems} className="documents-problems">
              {shown.map((p) => (
                <li key={p} className="field-error">
                  {t(PROBLEM_KEY[p])}
                </li>
              ))}
            </ul>
          )}
          <div className="documents-actions">
            <button type="submit" className="btn btn-primary" disabled={busy} aria-describedby={shown.length > 0 ? ids.problems : undefined}>
              {busy ? t('docKeeping') : t('docKeep')}
            </button>
            <button type="button" className="btn btn-ember" disabled={busy} onClick={() => void discard()}>
              {confirmDiscard ? fillTemplate(t('docDiscardConfirm'), { name: doc.name }) : t('docDiscard')}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setOpen(null);
                setNote(null);
              }}
            >
              {t('docBackToList')}
            </button>
          </div>
          {status}
        </form>
      </section>
    );
  }

  return (
    <section className="connections documents-screen" aria-labelledby={ids.title} onKeyDown={onKeyDown}>
      {head}
      {list !== null && list.length === 0 && <p className="sand">{t('docNone')}</p>}
      {list !== null && list.length > 0 && (
        <ul className="documents-list" aria-label={t('docListLabel')}>
          {list.map((doc) => (
            <li key={doc.id} className="documents-item">
              <span className="documents-item-words">
                <bdi className="documents-item-name">{doc.name}</bdi>
                <span className="sand small">
                  {t(FORMAT_KEY[doc.format])} · {t(doc.kept ? 'docStateKept' : 'docStateNew')}
                </span>
              </span>
              <button type="button" className="btn btn-ghost" aria-label={fillTemplate(t('docReviewOne'), { name: doc.name })} onClick={() => void review(doc)}>
                {t('docReview')}
              </button>
            </li>
          ))}
        </ul>
      )}
      {status}
    </section>
  );
}
