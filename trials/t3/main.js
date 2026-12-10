// T3 trial: RTL Electron shell with bundled brand fonts, captured at a forced Windows-style scale factor.
// Usage: T3_SCALE=1.25 electron .   -> writes out/*.png and out/results-<scale>.json
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const scale = process.env.T3_SCALE || '1';
app.commandLine.appendSwitch('force-device-scale-factor', scale);
const tag = 's' + scale.replace('.', '_');
const out = path.join(__dirname, 'out');
fs.mkdirSync(out, { recursive: true });

async function shot(theme, width) {
  const win = new BrowserWindow({
    width, height: 820, useContentSize: true, show: true, backgroundColor: '#0B0A1A',
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  await win.loadFile(path.join(__dirname, 'index.html'), { query: { theme } });
  const checks = await win.webContents.executeJavaScript('window.__t3()');
  await new Promise((r) => setTimeout(r, 400));
  const name = `${tag}-${theme}-${width}`;
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(out, name + '.png'), img.toPNG());
  if (width >= 1000) {
    const crop = await win.webContents.capturePage(checks.digitsRect);
    fs.writeFileSync(path.join(out, `${tag}-${theme}-digits.png`), crop.toPNG());
  }
  win.destroy();
  return { ...checks, captured: img.getSize() };
}

app.whenReady().then(async () => {
  const results = { scale, platform: process.platform, osRelease: require('os').release(), electron: process.versions.electron, chrome: process.versions.chrome, runs: {} };
  try {
    for (const theme of ['dark', 'light']) for (const width of [1280, 360]) {
      results.runs[`${theme}-${width}`] = await shot(theme, width);
    }
  } catch (e) { results.error = String(e && e.stack || e); }
  fs.writeFileSync(path.join(out, `results-${tag}.json`), JSON.stringify(results, null, 2));
  app.exit(results.error ? 1 : 0);
});
