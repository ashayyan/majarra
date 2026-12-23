/** P5-B6: words of the tray icon and its menu, which main shows on its own. */
export const TRAY_WORDS = Object.freeze({
  /** The icon's tooltip. */
  tooltip: 'Majarra is working in the background',
  open: 'Open Majarra',
  nothingRunning: 'Nothing is running now',
  chatsRunning: (n: number) => `Chats running: ${n}`,
  routinesRunning: (n: number) => `Routines running: ${n}`,
  pauseRoutines: 'Pause all routines',
  resumeRoutines: 'Resume routines',
  quit: 'Quit Majarra',
  /** The one notification after the window first hides, so the person knows where Majarra went. */
  hiddenTitle: 'Majarra is still working',
  hiddenBody: 'The window is closed and Majarra keeps working in the background. Open or quit it from its icon by the clock.',
});
