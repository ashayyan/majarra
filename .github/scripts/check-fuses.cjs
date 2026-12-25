// P0-B8: fail if the packaged Majarra.exe does not carry the Electron fuses we ship with.
// Usage (from apps/desktop/main, where @electron/fuses resolves):
//   node ../../../.github/scripts/check-fuses.cjs release/win-unpacked/Majarra.exe
// Also checks the asar holds only the bundled main, preload, the two workers and package.json, and that the
// renderer sits in resources/renderer, where main.ts looks for it when packaged.
const fs = require('fs');
const path = require('path');
// Resolve @electron/fuses from the working directory (apps/desktop/main), like check-electron.cjs.
const { getCurrentFuseWire, FuseV1Options } = require(
  require.resolve('@electron/fuses', { paths: [process.cwd()] }),
);

const exe = process.argv[2];
if (!exe || !fs.existsSync(exe)) {
  console.error('usage: check-fuses.cjs <path to packaged exe> (not found: ' + exe + ')');
  process.exit(2);
}

// @electron/fuses 1.x does not export FuseState: a fuse byte is ASCII '1' (on) or '0' (off).
const FUSE_ON = '1'.charCodeAt(0);
const FUSE_OFF = '0'.charCodeAt(0);

const want = {
  RunAsNode: false,
  EnableCookieEncryption: true,
  EnableEmbeddedAsarIntegrityValidation: true,
  OnlyLoadAppFromAsar: true,
  EnableNodeOptionsEnvironmentVariable: false,
  GrantFileProtocolExtraPrivileges: false,
};

let failed = false;
function fail(message) {
  console.error('FAIL ' + message);
  failed = true;
}

(async () => {
  const wire = await getCurrentFuseWire(exe);
  for (const [name, on] of Object.entries(want)) {
    const state = wire[FuseV1Options[name]];
    const got = state === FUSE_ON ? true : state === FUSE_OFF ? false : 'not set';
    if (got !== on) fail(`fuse ${name}: want ${on}, got ${got}`);
    else console.log(`ok   fuse ${name} = ${on}`);
  }

  // P12-P1: a macOS bundle keeps them in Majarra.app/Contents/Resources, not next to the binary.
  const macBundle = exe.match(/^(.*\.app)[\\/]Contents[\\/]MacOS[\\/]/);
  const resources = macBundle
    ? path.join(macBundle[1], 'Contents', 'Resources')
    : path.join(path.dirname(exe), 'resources');
  const asarPath = path.join(resources, 'app.asar');
  if (!fs.existsSync(asarPath)) fail('resources/app.asar missing');
  if (fs.existsSync(path.join(resources, 'app'))) fail('resources/app folder present next to app.asar');
  if (!fs.existsSync(path.join(resources, 'renderer', 'index.html'))) fail('resources/renderer/index.html missing');
  else console.log('ok   resources/renderer/index.html');

  if (fs.existsSync(asarPath)) {
    // The asar header is a JSON index after a 16-byte prefix; read the file list from it.
    const buf = fs.readFileSync(asarPath);
    const headerSize = buf.readUInt32LE(12);
    const header = JSON.parse(buf.subarray(16, 16 + headerSize).toString('utf8'));
    const files = [];
    (function walk(node, prefix) {
      for (const [name, entry] of Object.entries(node.files ?? {})) {
        const p = prefix ? `${prefix}/${name}` : name;
        if (entry.files) walk(entry, p);
        else files.push(p);
      }
    })(header, '');
    const allowed = new Set(['package.json', 'dist/main.cjs', 'dist/preload.cjs', 'dist/sheet-worker.cjs', 'dist/search-worker.cjs']);
    const extra = files.filter((f) => !allowed.has(f));
    const missing = [...allowed].filter((f) => !files.includes(f));
    if (extra.length) fail('unexpected files in app.asar: ' + extra.join(', '));
    if (missing.length) fail('missing from app.asar: ' + missing.join(', '));
    if (!extra.length && !missing.length) console.log('ok   app.asar holds ' + files.join(', '));

    // The spreadsheets' calculator is a wasm file inside its worker: base64 of the wasm header.
    let worker = header;
    for (const part of ['dist', 'sheet-worker.cjs']) worker = worker?.files?.[part];
    if (worker?.offset !== undefined) {
      const start = 8 + buf.readUInt32LE(4) + Number(worker.offset);
      const packed = buf.subarray(start, start + worker.size).includes('AGFzbQEAAAA');
      if (packed) console.log('ok   dist/sheet-worker.cjs holds the calculator');
      else fail('dist/sheet-worker.cjs does not hold the calculator (its wasm)');
    }
  }

  if (failed) process.exit(1);
  console.log('packaged app checks passed');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
