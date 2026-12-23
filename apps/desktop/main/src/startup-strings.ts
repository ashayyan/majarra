/**
 * Words main shows on its own when the renderer cannot (P1.5-F3 follow-up): native startup dialogs
 * and the load error page. Suhail's voice: what happened, then what to do; no exclamation marks.
 */
export const STARTUP_STRINGS = Object.freeze({
  /** Title of a native dialog. */
  title: 'Majarra',
  /** The local database could not be opened; the app quits. */
  databaseFailed: 'Majarra could not open its local database, so it cannot run right now.',
  /** Neither the interface nor its error page could load; the app quits. */
  uiFailed: 'Majarra could not load its interface. Close the app and open it again; if this keeps happening, reinstall Majarra.',
  /** Heading of the load error page. */
  loadErrorTitle: 'Majarra could not load its interface',
  /** Body of the load error page. */
  loadErrorBody: 'The interface files would not open. Close the app and open it again; if this keeps happening, reinstall Majarra.',
});
