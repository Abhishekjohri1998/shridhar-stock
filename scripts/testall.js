/**
 * Every suite, a few at a time (2026-12-23): `npm test` took ten minutes one after the other. Each
 * suite has its own build folder and its own ports, so they never meet. Prints each suite's last
 * lines and every failure, and exits 1 when any suite does. `node scripts/testall.js role api` runs
 * only those.
 */
const { spawn } = require('node:child_process');
const path = require('node:path');

const ALL = ['purchasing', 'role', 'link', 'billinglink', 'api', 'delivery', 'backup', 'unit', 'live', 'schema', 'tour'];
const AT_ONCE = 4;
const picked = process.argv.slice(2);
const queue = picked.length ? ALL.filter((s) => picked.includes(s)) : [...ALL];
const failed = [];
const began = Date.now();

function run(name) {
  return new Promise((resolve) => {
    const at = Date.now();
    const p = spawn(process.execPath, [path.join(__dirname, name + 'test.js')], { cwd: path.join(__dirname, '..') });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => {
      const lines = out.trim().split(/\r?\n/);
      const bad = lines.filter((l) => /\bFAIL\b|Error:|error TS/.test(l));
      if (code !== 0) failed.push(name);
      console.log((code === 0 ? 'ok   ' : 'FAIL ') + (name + 'test').padEnd(18) + ((Date.now() - at) / 1000).toFixed(0).padStart(4) + ' s  ' + (lines[lines.length - 1] ?? ''));
      if (code !== 0) console.log((bad.length ? bad : lines.slice(-15)).map((l) => '       ' + l).join('\n'));
      resolve();
    });
  });
}

(async () => {
  const worker = async () => {
    while (queue.length) await run(queue.shift());
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  console.log((failed.length ? 'FAILED: ' + failed.join(', ') : 'All suites passed') + ' in ' + ((Date.now() - began) / 1000).toFixed(0) + ' s');
  process.exit(failed.length ? 1 : 0);
})();
