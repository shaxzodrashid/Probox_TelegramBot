const { spawnSync } = require('node:child_process');
const { readdirSync } = require('node:fs');
const { join } = require('node:path');

// Node 20's test runner does not expand the recursive glob on Windows.
const specs = readdirSync('src', { recursive: true })
  .filter((file) => file.endsWith('.spec.ts'))
  .map((file) => join('src', file))
  .sort();

const { error, status } = spawnSync(
  process.execPath,
  [
    '--require',
    './test/offline.cjs',
    '--require',
    'ts-node/register/transpile-only',
    '--test',
    '--test-concurrency=2',
    '--test-force-exit',
    ...specs,
  ],
  { stdio: 'inherit', windowsHide: true },
);

if (error) throw error;
process.exitCode = status ?? 1;
