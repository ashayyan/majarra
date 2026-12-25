// Temporary: how long one small write and flush takes, on both drives, while something else runs.
const fs = require('node:fs');
const path = require('node:path');
const [out, stop, ...dirs] = process.argv.slice(2);
const files = dirs.map((d) => { fs.mkdirSync(d, { recursive: true }); return [d.slice(0, 2), fs.openSync(path.join(d, `probe-${process.pid}`), 'w')]; });
const bytes = Buffer.alloc(4096, 7);
const tick = () => {
  if (fs.existsSync(stop)) process.exit(0);
  for (const [name, fd] of files) {
    const t = process.hrtime.bigint();
    fs.writeSync(fd, bytes, 0, 4096, 0);
    fs.fsyncSync(fd);
    fs.appendFileSync(out, `${Date.now()} ${name} ${(Number(process.hrtime.bigint() - t) / 1e6).toFixed(1)}\n`);
  }
  setTimeout(tick, 150);
};
tick();
