// Temporary: the flush times of measure-disk.cjs per part of the run.
const fs = require('node:fs');
const [log, marks] = process.argv.slice(2);
const rows = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => l.split(' ')).map(([t, d, ms]) => ({ t: +t, d, ms: +ms }));
const parts = fs.readFileSync(marks, 'utf8').trim().split(/\r?\n/).map((l) => ({ t: +l.split(' ')[0], name: l.split(' ').slice(1).join(' ') }));
parts.forEach((p, i) => {
  const end = parts[i + 1]?.t ?? Infinity;
  for (const d of [...new Set(rows.map((r) => r.d))]) {
    const v = rows.filter((r) => r.d === d && r.t >= p.t && r.t < end).map((r) => r.ms).sort((a, b) => a - b);
    if (v.length) console.log(`FLUSH ${p.name.padEnd(22)} ${d} n=${String(v.length).padStart(4)} median=${v[v.length >> 1]} p90=${v[Math.floor(v.length * 0.9)]} max=${v.at(-1)} over1s=${v.filter((x) => x > 1000).length}`);
  }
});
