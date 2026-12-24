import { useEffect, useId, useState, type ReactNode } from 'react';
import { BOT_PACK_TEXT_MAX, type BotPackPreview, type BotSummary, type BotTemplate, type MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { pluralKey, type PluralKeys } from '../i18n/plural';
import { LineIcon } from '../icons/LineIcon';
import { Planet } from '../planets/Planet';
import { SuhailNote } from '../states/SuhailNote';
import { importBotPack, listBotTemplates, previewBotPack } from './api';

/** Main's codes for a pack, in the person's words. */
export function packErrorKey(code: string): MessageKey {
  switch (code) {
    case 'BOT_PACK_INVALID':
    case 'INVALID_PAYLOAD':
      return 'botPackInvalid';
    case 'BOT_PACK_SECRET':
      return 'botPackSecret';
    case 'BOT_LIMIT':
      return 'botsFull';
    default:
      return 'botPackError';
  }
}

/** P12-B14: each built-in template's name and line. */
const TEMPLATE_TEXT: Readonly<Record<string, { name: MessageKey; line: MessageKey }>> = {
  'sales-outbound': { name: 'botTemplateSales', line: 'botTemplateSalesLine' },
  'talent-scout': { name: 'botTemplateTalent', line: 'botTemplateTalentLine' },
  'paid-media': { name: 'botTemplateMedia', line: 'botTemplateMediaLine' },
  'expense-manager': { name: 'botTemplateExpenses', line: 'botTemplateExpensesLine' },
  'bug-reproduction': { name: 'botTemplateBugs', line: 'botTemplateBugsLine' },
  'chief-of-staff': { name: 'botTemplateChief', line: 'botTemplateChiefLine' },
  support: { name: 'botTemplateSupport', line: 'botTemplateSupportLine' },
  'finance-ops': { name: 'botTemplateFinance', line: 'botTemplateFinanceLine' },
};

const COUNT: PluralKeys = { one: 'botPackCountOne', other: 'botPackCountOther' };

interface BotPackImportProps {
  bridge: MajarraBridge;
  /** The pack's bots were created; the owner closes the sheet and re-reads the list. */
  onImported: (title: string, bots: BotSummary[]) => void;
  /** Stands before the button that opens this part, in the same line. */
  before?: ReactNode;
}

/**
 * Import a bot pack (P12-B13): paste its text or open its file, check it, read what it holds, then
 * add its bots. Nothing is created before Add; every bot starts at Ask every time, whatever the
 * pack says, and gets no PC app until the person allows one.
 */
export function BotPackImport({ bridge, onImported, before }: BotPackImportProps) {
  const t = useT();
  const ids = { section: useId(), text: useId(), file: useId(), hint: useId(), title: useId(), templates: useId() };
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<BotPackPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<MessageKey | null>(null);
  /** P12-B14: the app's templates, read once the section opens; null until then or on failure. */
  const [templates, setTemplates] = useState<BotTemplate[] | null>(null);
  /** The template the text came from, so its name shows. */
  const [templateId, setTemplateId] = useState<string | null>(null);

  useEffect(() => {
    if (!open || templates !== null) return;
    let live = true;
    void listBotTemplates(bridge).then((result) => {
      if (live && result.ok) setTemplates(result.value);
    });
    return () => {
      live = false;
    };
  }, [open, templates, bridge]);

  const change = (next: string) => {
    setText(next);
    setTemplateId(null);
    setPreview(null);
    setNote(null);
  };

  const check = async (pack = text) => {
    if (busy || pack.trim() === '') return;
    setBusy(true);
    setNote(null);
    const result = await previewBotPack(bridge, pack);
    setBusy(false);
    if (result.ok) setPreview(result.value);
    else setNote(packErrorKey(result.code));
  };

  const add = async () => {
    if (busy || !preview || preview.bots.length > preview.room) return;
    setBusy(true);
    setNote(null);
    const result = await importBotPack(bridge, text);
    setBusy(false);
    if (result.ok) onImported(shownTitle(preview), result.value);
    else setNote(packErrorKey(result.code));
  };

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > BOT_PACK_TEXT_MAX * 4) {
      setNote('botPackInvalid');
      return;
    }
    try {
      change((await file.text()).slice(0, BOT_PACK_TEXT_MAX));
    } catch {
      setNote('botPackError');
    }
  };

  const shownTitle = (p: BotPackPreview) => {
    const words = templateId === null ? undefined : TEMPLATE_TEXT[templateId];
    return words && p.tier === 'checked' ? t(words.name) : p.title;
  };
  const count = preview ? fillTemplate(t(pluralKey(preview.bots.length, COUNT)), { count: String(preview.bots.length) }) : '';
  const tooMany = preview !== null && preview.bots.length > preview.room;

  return (
    <div className="bot-pack">
      <div className="editor-actions">
        {before}
        <button
          type="button"
          className="btn btn-small btn-quiet"
          aria-expanded={open}
          aria-controls={open ? ids.section : undefined}
          onClick={() => setOpen((o) => !o)}
        >
          {t('botPackImportOpen')}
          <LineIcon name={open ? 'down' : 'chevron'} size={14} />
        </button>
      </div>
      {open && (
        <div id={ids.section} className="bot-pack-body">
          {templates !== null && templates.length > 0 && (
            <div className="field-group" role="group" aria-labelledby={ids.templates}>
              <p id={ids.templates} className="field-label">
                {t('botTemplatesLabel')}
              </p>
              <ul className="rows bot-templates">
                {templates.map((tpl) => {
                  const words = TEMPLATE_TEXT[tpl.id];
                  return (
                    <li key={tpl.id}>
                      <button
                        type="button"
                        className="row"
                        disabled={busy}
                        onClick={() => {
                          change(tpl.text);
                          setTemplateId(tpl.id);
                          void check(tpl.text);
                        }}
                      >
                        <span className="row-text">
                          <span>{words ? t(words.name) : tpl.title}</span>
                          {words && <span>{t(words.line)}</span>}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          <div className="field-group">
            <label htmlFor={ids.text} className="field-label">
              {t('botPackTextLabel')}
            </label>
            <textarea
              id={ids.text}
              className="field bot-pack-text"
              rows={3}
              spellCheck={false}
              maxLength={BOT_PACK_TEXT_MAX}
              value={text}
              aria-describedby={ids.hint}
              onChange={(e) => change(e.target.value)}
            />
            <p id={ids.hint} className="field-hint">
              {t('botPackTextHint')}
            </p>
          </div>
          <div className="editor-actions">
            <label htmlFor={ids.file} className="btn btn-small bot-pack-file">
              {t('botPackFileLabel')}
              <input
                id={ids.file}
                type="file"
                className="sr-only"
                accept=".json,application/json"
                onChange={(e) => {
                  void readFile(e.target.files?.[0]);
                  // The same file can be opened again after a change to it.
                  e.target.value = '';
                }}
              />
            </label>
            <button
              type="button"
              className="btn btn-small"
              disabled={busy || text.trim() === ''}
              aria-busy={(busy && !preview) || undefined}
              onClick={() => void check()}
            >
              {t('botPackCheck')}
            </button>
          </div>

          {preview && (
            <section className="bot-pack-preview" aria-labelledby={ids.title} role="region">
              <h4 id={ids.title} className="bot-pack-title" dir="auto">
                {shownTitle(preview)}
              </h4>
              <p className="field-hint" data-tier={preview.tier}>
                {t(preview.tier === 'checked' ? 'botPackChecked' : 'botPackCommunity')}
              </p>
              <p className="field-hint">{count}</p>
              <ul className="bot-pack-bots">
                {preview.bots.map((b, i) => (
                  <li key={i} className="bot-pack-bot">
                    <span aria-hidden="true">
                      <Planet color={b.avatar} size={44} reducedMotion />
                    </span>
                    <span>
                      <span dir="auto" className="bot-pack-name">
                        {b.name}
                      </span>
                      {(b.description || b.rolePrompt) && (
                        <span dir="auto" className="field-hint bot-pack-about">
                          {(b.description || b.rolePrompt).slice(0, 160)}
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
              {preview.apps.length > 0 && <p className="field-hint">{fillTemplate(t('botPackApps'), { apps: preview.apps.join(', ') })}</p>}
              <p className="field-hint">{t('botPackAskAlways')}</p>
              {tooMany && <p className="field-error">{fillTemplate(t('botPackNoRoom'), { room: String(preview.room) })}</p>}
              <button
                type="button"
                className="btn btn-small"
                aria-disabled={busy || tooMany || undefined}
                aria-busy={busy || undefined}
                onClick={() => void add()}
              >
                {t('botPackAdd')}
              </button>
            </section>
          )}

          {note && (
            <SuhailNote>
              <p className="suhail-note-text">{t(note)}</p>
            </SuhailNote>
          )}
        </div>
      )}
    </div>
  );
}
