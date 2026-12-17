import { autoUpdater } from 'electron-updater';
import type { AutoUpdaterEvent, AutoUpdaterLike } from './auto-update.js';

/**
 * electron-updater behind AutoUpdaterLike (P5-B3, automatic updates). Reads app-update.yml, which
 * electron-builder writes into the installed app from electron-builder.yml's `publish` (GitHub,
 * ashayyan/majarra). Its own logging is off: main logs outcomes only, never addresses or paths.
 * No publisherName is set while the builds are unsigned, so the download is tied to the release by
 * the sha512 in the release's latest.yml, fetched over https.
 */
export function electronAutoUpdater(): AutoUpdaterLike {
  const updater = autoUpdater;
  updater.logger = null;
  // Only the listener shape matters here; electron-updater's typed emitter has one overload per event.
  const emitter = updater as unknown as { on(event: string, listener: (info: unknown) => void): unknown };
  return {
    configure(options) {
      updater.autoDownload = options.autoDownload;
      updater.autoInstallOnAppQuit = options.autoInstallOnAppQuit;
      updater.allowPrerelease = options.allowPrerelease;
      updater.allowDowngrade = options.allowDowngrade;
    },
    async check() {
      await updater.checkForUpdates();
    },
    quitAndInstall() {
      // Silent install, then start Majarra again.
      updater.quitAndInstall(true, true);
    },
    on(event: AutoUpdaterEvent, listener: (info: unknown) => void) {
      emitter.on(event, listener);
    },
  };
}
