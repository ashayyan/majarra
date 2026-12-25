/* eslint-disable @typescript-eslint/no-require-imports, no-undef -- Electron's -r loads CommonJS only */
// Runs in Electron's main process before the app (launchApp's `before`): keeps the words of every
// system dialog in `globalThis.shownDialogs` and answers it with its first button.
const { dialog } = require('electron');

globalThis.shownDialogs = [];
dialog.showMessageBox = async (options) => {
  globalThis.shownDialogs.push(options.message);
  return { response: 0, checkboxChecked: false };
};
