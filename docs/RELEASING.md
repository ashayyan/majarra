# Releasing Majarra

How a Windows release is cut, and how installed copies update themselves (P5-B3, 2026-12-17).

## Cut a release

1. Pick the version. A beta is `0.1.0-beta.1`, `0.1.0-beta.2`, ...; a release is `0.1.0`.
2. Start the **Release** workflow, one of two ways:
   - GitHub, Actions, Release, Run workflow, on `main`, with the version (no `v`), or
   - push a tag: `git tag v0.1.0-beta.1 <commit> && git push origin v0.1.0-beta.1`.
3. The workflow runs lint, typecheck and tests, builds the NSIS installer with that version, checks
   its fuses and that `latest.yml` names the installer with the right version, size and sha512,
   installs it, starts it and uninstalls it, then makes a **draft** release with:
   `Majarra-Setup-<version>.exe`, `Majarra-Setup-<version>.exe.blockmap`, `latest.yml`, and the own
   server bundle. A version with a `-` part becomes a pre-release.
4. Open the draft under Releases, read it, and press **Publish release**. Nothing reaches anyone
   before that. Publishing creates the tag (for a manual run); the workflow starts again, sees the
   release, and builds nothing.

Never edit or re-upload `latest.yml` or the installer by hand: the installed app refuses a download
whose sha512 does not match `latest.yml`.

## How installed copies update

- Windows installer builds (any version but `0.0.0`) update themselves with electron-updater: a minute
  after start and every 6 hours they read `latest.yml` from the newest published release, download
  the installer in the background, check its sha512, and show "Update ready, restart to finish" with
  Restart now and Later. Later installs it when Majarra quits. Settings > Updates turns this off.
- A beta build follows newer betas and releases; a release build follows releases only (GitHub's
  "latest" never points at a pre-release).
- macOS and Linux builds only tell the person a newer release is out (Settings > Updates opens its
  page). macOS cannot update itself until the app is signed; no Linux download ships with releases yet.
- Builds from `main` (`0.0.0`, as CI installs them) and dev runs never update themselves.

## Signing comes later

The builds are not code-signed yet. Windows SmartScreen warns on first install, and the updater has
no publisher to check: what ties a download to the release is the sha512 in `latest.yml`, fetched
over https from the release. When a code-signing certificate is approved, set
`win.signtoolOptions.publisherName` (and the signing options) in `apps/desktop/main/electron-builder.yml`;
electron-builder then writes the publisher into `app-update.yml` and the updater also refuses an
installer that is not signed by it. macOS needs an Apple Developer ID before it can update itself.
