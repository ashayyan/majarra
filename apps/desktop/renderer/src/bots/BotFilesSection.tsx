/**
 * Files one bot remembers (P12-M1b), in the bot's editor once the bot exists. The person picks
 * them in main's own dialog; only names show here. The bot reads them again at the start of each
 * new chat with it, as outside text. A file moved or gone is marked, to be picked again.
 */
import { useEffect, useId, useState } from 'react';
import { BOT_FILES_MAX, type BotFileRefusal, type BotFileView, type MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { addBotFiles, listBotFiles, removeBotFile, repickBotFile, type BotFilesResult, type BotFilesView } from './botFiles';

const REFUSAL_KEY: Readonly<Record<BotFileRefusal, MessageKey>> = {
  full: 'botFilesFull',
  duplicate: 'botFilesDuplicate',
  too_large: 'botFilesTooLarge',
  not_text: 'botFilesNotText',
  unreadable: 'botFilesUnreadable',
};

export function BotFilesSection({ bridge, botId }: { bridge: MajarraBridge; botId: string }) {
  const t = useT();
  const ids = { label: useId(), hint: useId() };
  const [files, setFiles] = useState<BotFileView[] | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void listBotFiles(bridge, botId).then((r) => {
      if (live) setFiles(r.ok ? r.value.files : []);
    });
    return () => {
      live = false;
    };
  }, [bridge, botId]);

  const run = async (call: () => Promise<BotFilesResult<BotFilesView>>, oneName?: string) => {
    if (busy) return;
    setBusy(true);
    const r = await call();
    setBusy(false);
    if (!r.ok) {
      setNotes([t('botFilesFailed')]);
      return;
    }
    setFiles(r.value.files);
    setNotes(r.value.refused.map((x) => fillTemplate(t(REFUSAL_KEY[x.reason]), { name: x.name || oneName || '' })));
  };

  const full = files !== null && files.length >= BOT_FILES_MAX;

  return (
    <fieldset className="bot-field bot-files" aria-describedby={ids.hint}>
      <legend className="field-label" id={ids.label}>
        {t('botFilesLabel')}
      </legend>
      <p id={ids.hint} className="field-hint">
        {t('botFilesHint')}
      </p>
      {files !== null &&
        (files.length === 0 ? (
          <p className="pc-none muted small">{t('botFilesNone')}</p>
        ) : (
          <ul className="pc-app-list" aria-labelledby={ids.label}>
            {files.map((f) => (
              <li key={f.id} className="pc-app bot-file">
                <span className="pc-app-name" dir="auto">
                  {f.name}
                </span>
                {f.missing && <span className="bot-file-missing small">{t('botFilesMissing')}</span>}
                {f.missing && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    aria-label={fillTemplate(t('botFilesRepickOne'), { name: f.name })}
                    aria-disabled={busy || undefined}
                    onClick={() => void run(() => repickBotFile(bridge, botId, f.id), f.name)}
                  >
                    {t('botFilesRepick')}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  aria-label={fillTemplate(t('botFilesRemoveOne'), { name: f.name })}
                  aria-disabled={busy || undefined}
                  onClick={() => void run(() => removeBotFile(bridge, botId, f.id))}
                >
                  {t('botFilesRemove')}
                </button>
              </li>
            ))}
          </ul>
        ))}
      <div className="pc-add-row">
        <button
          type="button"
          className="btn btn-ghost btn-small"
          aria-disabled={busy || full || undefined}
          onClick={() => {
            if (full) {
              setNotes([t('botFilesAtLimit')]);
              return;
            }
            void run(() => addBotFiles(bridge, botId));
          }}
        >
          {t('botFilesAdd')}
        </button>
      </div>
      {notes.length > 0 && (
        <ul className="field-error bot-files-notes" role="alert">
          {notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}
