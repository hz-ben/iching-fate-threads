#!/usr/bin/env node
// @ts-check
import { spawnSync } from 'node:child_process';

// Clear hook-injected GIT_* variables so git commands always resolve from cwd.
for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE']) {
  delete process.env[key];
}

let base = process.env.CI_BASE || process.env.PRE_PUSH_BASE || '';
let withPg = process.env.PRE_PUSH_PG === '1';
let skipBuild = process.env.PRE_PUSH_SKIP_BUILD === '1';

const args = process.argv.slice(2);
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === '--') continue;
  if (arg === '--base') {
    base = args[i + 1] || '';
    i += 1;
  } else if (arg.startsWith('--base=')) {
    base = arg.slice('--base='.length);
  } else if (arg === '--with-pg') {
    withPg = true;
  } else if (arg === '--skip-build') {
    skipBuild = true;
  } else {
    console.error(`Unknown argument: ${arg}`);
    process.exit(2);
  }
}

function run(command, cmdArgs) {
  console.log(`\n▶ ${[command, ...cmdArgs].join(' ')}`);
  const res = spawnSync(command, cmdArgs, { stdio: 'inherit' });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

function commitExists(ref) {
  if (!ref) return false;
  return spawnSync('git', ['cat-file', '-e', `${ref}^{commit}`], { stdio: 'ignore' }).status === 0;
}

function countCommitsInRange(fromRef) {
  const res = spawnSync('git', ['rev-list', '--count', `${fromRef}..HEAD`], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (res.status !== 0) return 0;
  return Number.parseInt(res.stdout.trim(), 10) || 0;
}

function runGitleaks(scanBase) {
  const probe = spawnSync('gitleaks', ['version'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  if (probe.status !== 0) {
    console.error('\n❌ gitleaks is not on PATH.');
    console.error('Refusing to skip secret scanning. Install it first:');
    if (process.platform === 'darwin') {
      console.error('  brew install gitleaks');
    } else {
      console.error('  https://github.com/gitleaks/gitleaks/releases');
    }
    process.exit(1);
  }

  if (scanBase && commitExists(scanBase) && countCommitsInRange(scanBase) > 0) {
    run('gitleaks', ['git', '--redact', '--verbose', `--log-opts=${scanBase}..HEAD`, '.']);
  } else {
    run('gitleaks', ['git', '--redact', '--verbose', '.']);
  }
}

console.log('=== Local PR / CI Gate ===');
runGitleaks(base);
run('node', ['scripts/check-basic.mjs']);
run('bun', ['run', 'typecheck']);
run('bun', ['run', 'test']);

if (!skipBuild) {
  run('bun', ['run', 'build:web']);
}

if (withPg) {
  run('bun', ['run', 'test:pg']);
}

console.log('\n✓ Local PR / CI gate passed.');
