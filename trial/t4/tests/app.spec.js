const { test, expect, _electron: electron } = require('@playwright/test');
const path = require('path');

// APP_EXE set: launch the packaged build. Unset: launch from source.
test('app opens in Arabic RTL with an LTR code block', async () => {
  const exe = process.env.APP_EXE;
  const t0 = Date.now();
  const app = exe
    ? await electron.launch({ executablePath: exe })
    : await electron.launch({ args: [path.join(__dirname, '..')] });
  const win = await app.firstWindow();
  await expect(win.locator('#greeting')).toHaveText('مرحبا بك في مجرة');
  const openMs = Date.now() - t0;
  console.log(`window ready in ${openMs} ms (${exe ? 'packaged' : 'source'})`);

  await expect(win.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(win.locator('#code')).toHaveCSS('direction', 'ltr');
  expect(await win.title()).toBe('مجرة');
  expect(await app.evaluate(({ app }) => app.isPackaged)).toBe(Boolean(exe));

  await win.screenshot({ path: path.join(__dirname, '..', 'test-results', 'window.png') });
  expect(openMs).toBeLessThan(5000); // AC12 budget
  await app.close();
});
