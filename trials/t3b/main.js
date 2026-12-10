// T3b: Jersey 10 digit legibility on Windows (ClearType) at a forced scale factor, plus brand board captures.
// Usage: T3B_SCALE=1.25 electron .  -> out/*.png and out/results-<tag>.json
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const scale = process.env.T3B_SCALE || '1';
const board = process.env.T3B_BOARD; // absolute path to docs/brand/brand-board.html
app.commandLine.appendSwitch('force-device-scale-factor', scale);
const tag = 's' + scale.replace('.', '_');
const out = path.join(__dirname, 'out');
fs.mkdirSync(out, { recursive: true });

const PAIRS_EXTRA = [['5', 'S'], ['8', 'B'], ['0', 'O'], ['2', 'Z'], ['8', '$'], ['5', '$']];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Binary ink mask with the same 50% rule as the Linux font test; also counts colour-fringe pixels (ClearType evidence).
function mask(img) {
  const { width, height } = img.getSize();
  const buf = img.toBitmap(); // BGRA
  const bits = new Uint8Array(width * height);
  let fringe = 0;
  let ink = 0;
  for (let i = 0; i < width * height; i++) {
    const b = buf[i * 4], g = buf[i * 4 + 1], r = buf[i * 4 + 2];
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (lum > 127) { bits[i] = 1; ink++; }
    if (Math.max(r, g, b) - Math.min(r, g, b) > 40) fringe++;
  }
  return { width, height, bits, fringe, ink };
}

function diff(a, b) {
  const w = Math.min(a.width, b.width), h = Math.min(a.height, b.height);
  let d = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (a.bits[y * a.width + x] !== b.bits[y * b.width + x]) d++;
  return d;
}

app.whenReady().then(async () => {
  const results = { scale, platform: process.platform, osRelease: require('os').release(), electron: process.versions.electron, chrome: process.versions.chrome, sizes: {}, board: {} };
  const win = new BrowserWindow({
    width: 1280, height: 900, useContentSize: true, show: false, enableLargerThanScreen: true, backgroundColor: '#000000',
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  try {
    await win.loadFile(path.join(__dirname, 'glyphs.html'));
    const info = await win.webContents.executeJavaScript('window.__cells()');
    await sleep(500);
    results.fontLoaded = info.fontLoaded;
    const maps = {};
    let fringe = 0;
    for (const c of info.cells) {
      const m = mask(await win.webContents.capturePage(c.rect));
      fringe += m.fringe;
      (maps[c.size] ||= {})[c.ch] = m;
    }
    results.colourFringePixels = fringe;
    for (const [size, m] of Object.entries(maps)) {
      const digits = '0123456789';
      let min = { pair: null, d: Infinity };
      const all = {};
      for (let i = 0; i < 10; i++) for (let j = i + 1; j < 10; j++) {
        const d = diff(m[digits[i]], m[digits[j]]);
        all[digits[i] + digits[j]] = d;
        if (d < min.d) min = { pair: digits[i] + digits[j], d };
      }
      const extra = {};
      for (const [a, b] of PAIRS_EXTRA) extra[a + 'vs' + b] = diff(m[a], m[b]);
      const empty = digits.split('').filter((c) => m[c].ink === 0);
      results.sizes[size] = { devicePx: Math.round(size * Number(scale)), minPair: min.pair, minDiff: min.d, extra, empty, allPairs: all };
    }
    const kpi = await win.webContents.capturePage(info.kpiRect);
    fs.writeFileSync(path.join(out, `${tag}-jersey-kpi.png`), kpi.toPNG());
    const gridImg = await win.webContents.capturePage({ x: 0, y: 0, width: 1280, height: info.kpiRect.y });
    fs.writeFileSync(path.join(out, `${tag}-jersey-grid.png`), gridImg.toPNG());
  } catch (e) { results.glyphError = String((e && e.stack) || e); }

  if (board) {
    for (const [theme, width] of [['dark', 1280], ['light', 1280], ['dark', 360]]) {
      try {
        win.setContentSize(width, 900);
        await win.loadFile(board, { query: theme === 'light' ? { theme: 'light' } : {} });
        const st = await win.webContents.executeJavaScript(`(async()=>{await document.fonts.ready;await new Promise(r=>setTimeout(r,800));
          return {h:document.documentElement.scrollHeight, sw:document.documentElement.scrollWidth, cw:document.documentElement.clientWidth,
          jersey:document.fonts.check('36px "Jersey 10"'), plex:document.fonts.check('16px "IBM Plex Sans Arabic"'),
          readex:document.fonts.check('24px "Readex Pro"'), pixelify:document.fonts.check('16px "Pixelify Sans"')}})()`);
        const h = Math.min(st.h, 6000);
        win.setContentSize(width, h);
        await sleep(600);
        const img = await win.webContents.capturePage();
        fs.writeFileSync(path.join(out, `${tag}-board-${theme}-${width}.png`), img.toPNG());
        results.board[`${theme}-${width}`] = { ...st, horizontalOverflow: st.sw > st.cw, captured: img.getSize() };
      } catch (e) { results.board[`${theme}-${width}`] = { error: String((e && e.stack) || e) }; }
    }
  }
  win.destroy();
  fs.writeFileSync(path.join(out, `results-${tag}.json`), JSON.stringify(results, null, 2));
  app.exit(0);
});
