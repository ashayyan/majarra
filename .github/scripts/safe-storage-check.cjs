// Runs inside Electron (see run-safe-storage-check.cjs). Checks, with the real OS encryption,
// that the async safeStorage calls Majarra now uses round-trip, and that values the app saved
// earlier with the sync encryptString still decrypt with decryptStringAsync. No real secret.
const fs = require('fs');
const { app, safeStorage } = require('electron');

const fail = (why) => {
  console.error('safeStorage check failed: ' + why);
  app.exit(1);
};

app.whenReady().then(async () => {
  try {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) return fail('async encryption is not available');
    const text = 'majarra-check clé ✓ ' + Date.now();
    const blob = await safeStorage.encryptStringAsync(text);
    if (blob.includes(Buffer.from(text))) return fail('the async blob holds the plain text');
    const back = await safeStorage.decryptStringAsync(blob);
    if (back.result !== text) return fail('async round trip gave other text');
    console.log('async round trip ok, shouldReEncrypt=' + back.shouldReEncrypt);
    if (safeStorage.isEncryptionAvailable()) {
      const legacy = safeStorage.encryptString(text);
      const read = await safeStorage.decryptStringAsync(legacy);
      if (read.result !== text) return fail('a sync-written value did not decrypt with the async call');
      console.log('sync-written value reads with the async call, shouldReEncrypt=' + read.shouldReEncrypt);
    } else {
      return fail('sync encryption unavailable, so old values could not be checked');
    }
    // The verdict, before closing: Electron itself can crash while it closes (see the runner).
    fs.writeFileSync(process.env.MAJARRA_CHECK_VERDICT, 'passed');
    app.exit(0);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
});
