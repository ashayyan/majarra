// P5-Q1: fail when the Windows NSIS installer is no longer a deliberate per-user install.
//
// The install scope is decided twice, and this script reads both places so a change that flips
// the scope without saying so fails CI on the runner, before any real PC is needed (the runner
// checks after a real silent install are P0-Q4's, in install-smoke.ps1):
//   - apps/desktop/main/electron-builder.yml: nsis.perMachine false, allowElevation false,
//     oneClick true, productName Majarra, extraMetadata.name majarra, publish null (a release is
//     the owner's call, and builds stay unsigned until the owner approves a certificate);
//   - apps/desktop/main/build/installer.nsh: the uninstall data question is still wired in.
// The packaged package name `majarra` (extraMetadata) is what puts the install folder at
// %LOCALAPPDATA%\Programs\majarra and the user data at %APPDATA%\majarra (electron-builder's
// per-user one-click target and Electron's app.getPath('userData')).
// Usage: node .github/scripts/check-installer-scope.mjs
import { readFileSync } from 'node:fs';

const ymlPath = 'apps/desktop/main/electron-builder.yml';
const nshPath = 'apps/desktop/main/build/installer.nsh';

let failed = false;
const ok = (message) => console.log(`ok   ${message}`);
const fail = (message) => {
  console.error(`::error file=${ymlPath}::${message}`);
  failed = true;
};

/** The value a top-level or section key holds, or undefined. Reads `key: value` lines only. */
function scalar(text, key) {
  const line = text.split('\n').find((l) => l.trimStart().startsWith(`${key}:`));
  if (line === undefined) return undefined;
  return line.slice(line.indexOf(':') + 1).trim();
}

let yml;
try {
  yml = readFileSync(ymlPath, 'utf8');
} catch {
  console.error(`::error::cannot read ${ymlPath}`);
  process.exit(2);
}

// Identity: one product, one fixed id (appId change = new uninstall key, PLAN/electron-builder note).
for (const [key, want] of [['appId', 'app.majarra.desktop'], ['productName', 'Majarra']]) {
  const got = scalar(yml, key);
  (got === want ? ok : fail)(`${key}: ${got ?? '(missing)'}${got === want ? '' : `, want ${want}`}`);
}

// Per-user scope: a per-machine build would flip any of these three.
for (const [key, want] of [['perMachine', 'false'], ['allowElevation', 'false'], ['oneClick', 'true']]) {
  const got = scalar(yml, key);
  (got === want ? ok : fail)(`nsis.${key}: ${got ?? '(missing)'}${got === want ? '' : `, want ${want} (per-user)`}`);
}

// Deliberate install folder: the packaged package name is the last path element of
// %LOCALAPPDATA%\Programs\<name> and the %APPDATA% data folder (T4 finding, electron-builder.yml note).
const name = scalar(yml, 'name');
if (name === 'majarra') ok('extraMetadata.name: majarra (installs to %LOCALAPPDATA%\\Programs\\majarra, data in %APPDATA%\\majarra)');
else fail(`extraMetadata.name: ${name ?? '(missing)'}, want majarra (the install folder follows it)`);

// A silent uninstall keeps the data unless the person says yes (P5-B3), and the custom question
// in installer.nsh is still wired into the NSIS build.
const deleteAppData = scalar(yml, 'deleteAppDataOnUninstall');
(deleteAppData === 'false' ? ok : fail)(`nsis.deleteAppDataOnUninstall: ${deleteAppData ?? '(missing)'}, want false`);
if (scalar(yml, 'include') === 'build/installer.nsh') ok('nsis.include: build/installer.nsh');
else fail('nsis.include: the custom uninstall question (build/installer.nsh) is not wired in');
let nsh;
try {
  nsh = readFileSync(nshPath, 'utf8');
  (nsh.includes('customUnInstall') ? ok : fail)('installer.nsh still answers the delete-data question');
} catch {
  fail(`cannot read ${nshPath}`);
}

// Windows target only, x64, named Majarra-Setup-<version>.exe (what install-smoke.ps1 and the
// Release workflow both look for).
const artifact = scalar(yml, 'artifactName');
(artifact === 'Majarra-Setup-${version}.${ext}' ? ok : fail)(`win.artifactName: ${artifact ?? '(missing)'}, want Majarra-Setup-\${version}.\${ext}`);

// The owner's calls, not CI's: no publishing, no signing. Fail if either appeared.
const publish = scalar(yml, 'publish');
(publish === 'null' ? ok : fail)(`publish: ${publish ?? '(missing)'}, want null (publishing is the owner's call)`);
const signers = ['certificateFile', 'certificateSubjectName', 'certificatePassword', 'sign', 'azureSignOptions', 'CSC_LINK', 'CSC_KEY_PASSWORD']
  .filter((key) => scalar(yml, key) !== undefined);
(signers.length === 0 ? ok : fail)(signers.length === 0 ? 'no signing configuration (builds stay unsigned until the owner decides)' : `signing configuration found: ${signers.join(', ')}`);

if (failed) {
  console.error('installer scope is not the deliberate per-user shape (P5-Q1)');
  process.exit(1);
}
console.log('installer scope: per-user, as decided (P5-Q1)');
