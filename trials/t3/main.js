// T3 trial: RTL Electron shell with bundled brand fonts, captured at a forced Windows-style scale factor.
// Usage: T3_SCALE=1.25 electron .   -> writes out/*.png and out/results-<scale>.json
// The CI screen is 1024x768, so windows stay hidden (not clamped to the screen) and are captured off-screen.
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const scale = process.env.T3_SCALE || '1';
app.commandLine.appendSwitch('force-device-scale-factor', scale);
const tag = 's' + scale.replace('.', '_');
const out = path.join(__dirname, 'out');
fs.mkdirSync(out, { recursive: true });

async function load(win, theme) {
  for (let i = 0; i < 3; i++) {
    try { await win.loadFile(path.join(__dirname, 'index.html'), { query: { theme } }); return; }
    catch (e) { if (i === 2) throw e; await new Promise((r) => setTimeout(r, 500)); }
  }
}

async function shot(win, theme, width) {
  win.setContentSize(width, 900);
  await load(win, theme);
  const checks = await win.webContents.executeJavaScript('window.__t3()');
  await new Promise((r) => setTimeout(r, 400));
  const name = `${tag}-${theme}-${width}`;
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(out, name + '.png'), img.toPNG());
  if (width >= 1000) {
    const crop = await win.webContents.capturePage(checks.digitsRect);
    fs.writeFileSync(path.join(out, `${tag}-${theme}-digits.png`), crop.toPNG());
  }
  return { ...checks, captured: img.getSize(), contentSize: win.getContentSize() };
}

app.whenReady().then(async () => {
  const results = { scale, platform: process.platform, osRelease: require('os').release(), electron: process.versions.electron, chrome: process.versions.chrome, runs: {} };
  const win = new BrowserWindow({
    width: 1280, height: 900, useContentSize: true, show: false, enableLargerThanScreen: true, backgroundColor: '#0B0A1A',
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  for (const theme of ['dark', 'light']) for (const width of [1280, 360]) {
    try { results.runs[`${theme}-${width}`] = await shot(win, theme, width); }
    catch (e) { results.runs[`${theme}-${width}`] = { error: String((e && e.stack) || e) }; }
  }
  win.destroy();
  fs.writeFileSync(path.join(out, `results-${tag}.json`), JSON.stringify(results, null, 2));
  app.exit(0);
});
