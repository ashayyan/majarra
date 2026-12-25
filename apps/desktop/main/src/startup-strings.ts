/**
 * Words main shows on its own when the renderer cannot (P1.5-F3 follow-up): native startup dialogs
 * and the load error page. Suhail's voice: what happened, then what to do; no exclamation marks.
 */
export const STARTUP_STRINGS = Object.freeze({
  /** Title of a native dialog. */
  title: 'Majarra',
  /** The local database could not be opened; the app quits. */
  databaseFailed: 'Majarra could not open its local database, so it cannot run right now.',
  /** Under it: the person's data is still there. */
  databaseWhere: 'Nothing was deleted. Your data is in {folder}. If the disk is full, free some space and open Majarra again. The steps to go back to an earlier copy are on github.com/ashayyan/majarra, in docs/BACKUP.md.',
  /** The other words of this question, with the space it needs, come from `safetyCopyWords` in core. */
  copyFailedHint: 'Free some space and open Majarra again. If you update without a copy, you cannot go back to the older Majarra with your data.',
  copyFailedOther: 'Close Majarra and copy the folder {folder} to a safe place first. If you update without a copy, you cannot go back to the older Majarra with your data.',
  copySkip: 'Update without a copy',
  quit: 'Quit',
  /** While a large database is copied. */
  copying: 'Majarra is keeping a copy of your data before it updates it. This can take a few minutes.',
  /** The data was used by a newer version, and there is a copy from before it was updated. */
  tooNewCopy:
    'Your data was last used by a newer Majarra. You can open the copy from before that update, with everything as it was on {date}. Newer chats stay in a separate file.',
  tooNewNoCopy: 'Your data was last used by a newer Majarra. Install the newer Majarra to open it.',
  openCopy: 'Open the copy',
  copyDamaged: 'That copy is damaged and cannot be opened. Nothing was changed.',
  copyHeld: 'The copy could not be opened, because another program is using it or the folder. Nothing was changed. Close other programs and try again.',
  /** After a copy was opened. */
  paused: 'Routines and goals are paused, so nothing runs twice. Turn on again what you want to go on. Messages that were waiting stay in their chat until you send them.',
  ok: 'OK',
  /** Neither the interface nor its error page could load; the app quits. */
  uiFailed: 'Majarra could not load its interface. Close the app and open it again; if this keeps happening, reinstall Majarra.',
  /** Heading of the load error page. */
  loadErrorTitle: 'Majarra could not load its interface',
  /** Body of the load error page. */
  loadErrorBody: 'The interface files would not open. Close the app and open it again; if this keeps happening, reinstall Majarra.',
});
