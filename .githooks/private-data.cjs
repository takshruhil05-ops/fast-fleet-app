// Checks what is about to be committed. Prints file and line only, never the value found.
const { execFileSync } = require('node:child_process');
const git = (...a) => execFileSync('git', a, { maxBuffer: 1e8 });
const files = git('diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z').toString().split('\0').filter(Boolean);
const banned = /(^|\/)(data\/|\.env)|\.(sqlite|db)(-wal|-shm)?$|\.log$/i;
const truck = /\b[A-Z]{2}[ -]?(\d{1,2})[ -]?[A-Z]{1,3}[ -]?\d{4}\b/gi;
const secret = /(secret|password|passwd|token|api[_-]?key|client[_-]?id)["'`]?\s*[:=]\s*["'`]?(?=[\w-]*\d)[\w-]{20,}/i;
const found = [];
for (const f of files) {
  if (banned.test(f)) { found.push(`${f}: private file type`); continue; }
  const raw = git('show', `:${f}`);
  if (raw.includes(0)) continue;
  raw.toString().split('\n').forEach((line, i) => {
    if ([...line.matchAll(truck)].some(m => m[1] !== '00')) found.push(`${f}:${i + 1}: looks like a real truck number`);
    if (secret.test(line)) found.push(`${f}:${i + 1}: looks like a password or key`);
  });
}
if (found.length) { console.error('Commit stopped: private data.\n' + found.join('\n')); process.exit(1); }
