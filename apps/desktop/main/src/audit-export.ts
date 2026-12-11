import type { AuditEvent, AuditFilter, Locale } from '@majarra/shared';

/**
 * P4-F1 "Save a copy" of the logbook. Main asks where with its own native save dialog and writes
 * the file itself: the renderer never touches the file system and never names a path. The
 * entries come from the audit log, whose summaries were redacted before they were stored, so the
 * copy holds no secret value.
 */

/** The slice of Electron's dialog.showSaveDialog answer this module reads. */
export interface SaveDialogAnswer {
  canceled: boolean;
  filePath?: string | undefined;
}

export interface SaveDialogOptions {
  title: string;
  buttonLabel: string;
  defaultPath: string;
  filters: { name: string; extensions: string[] }[];
  properties: ['createDirectory', 'showOverwriteConfirmation'];
}

export interface AuditSaverDeps {
  /** Electron's dialog.showSaveDialog, bound to the app window when there is one. */
  showSaveDialog: (options: SaveDialogOptions) => Promise<SaveDialogAnswer>;
  writeFile: (filePath: string, contents: string) => Promise<void>;
  /** The UI language, for the dialog's own words. */
  locale: () => Locale;
  /** Where the dialog opens (the Documents folder). */
  defaultDir: () => string;
}

/** What the audit.export handler hands to main: the file name it suggests and the JSON. */
export interface AuditCopy {
  readonly suggestedName: string;
  readonly json: string;
}

/** True once written; false when the person closed the dialog. Throws when the write fails. */
export type AuditSaver = (copy: AuditCopy) => Promise<boolean>;

const WORDS: Readonly<Record<Locale, { title: string; button: string; filter: string }>> = Object.freeze({
  ar: { title: 'احفظ نسخة من السجل', button: 'احفظ', filter: 'ملف JSON' },
  en: { title: 'Save a copy of the logbook', button: 'Save', filter: 'JSON file' },
});

/** Only a plain file name joins the folder: no separators, no dots in front. */
const SAFE_NAME = /^[a-z0-9][a-z0-9-]{0,80}\.json$/;

export function createAuditSaver(deps: AuditSaverDeps): AuditSaver {
  return async ({ suggestedName, json }) => {
    const words = WORDS[deps.locale()] ?? WORDS.en;
    const name = SAFE_NAME.test(suggestedName) ? suggestedName : 'majarra-logbook.json';
    const answer = await deps.showSaveDialog({
      title: words.title,
      buttonLabel: words.button,
      defaultPath: joinPath(deps.defaultDir(), name),
      filters: [{ name: words.filter, extensions: ['json'] }],
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    });
    if (answer.canceled || !answer.filePath) return false;
    await deps.writeFile(answer.filePath, json);
    return true;
  };
}

function joinPath(dir: string, name: string): string {
  if (dir === '') return name;
  const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/';
  return dir.endsWith(sep) ? `${dir}${name}` : `${dir}${sep}${name}`;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** majarra-logbook-2026-12-11.json, on the local day. */
export function auditCopyName(now: Date): string {
  return `majarra-logbook-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.json`;
}

/**
 * The file's content: what it is, when it was made, the filters, and the entries newest first,
 * field by field as audit.list answers them. Nothing else from main goes in.
 */
export function auditCopyJson(events: readonly AuditEvent[], filter: AuditFilter, now: Date): string {
  return `${JSON.stringify(
    {
      format: 'majarra-logbook',
      version: 1,
      savedAt: now.toISOString(),
      note: 'Secrets were masked (‹secret:…›) before each entry was written; this copy holds none.',
      filter: { kinds: filter.kinds ?? 'all', botId: filter.botId ?? 'all' },
      count: events.length,
      entries: events.map((e) => ({
        id: e.id,
        at: e.at,
        kind: e.kind,
        threadId: e.threadId,
        runId: e.runId,
        botId: e.botId,
        roomId: e.roomId,
        summary: e.summary,
      })),
    },
    null,
    2,
  )}\n`;
}
