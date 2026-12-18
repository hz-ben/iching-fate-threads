#!/usr/bin/env node
// @ts-check
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';

const EMPTY_FILE_EXEMPTIONS = new Set(['.gitkeep', '.gitignore']);
const CONFLICT_MARKER_RE = new RegExp(`^(?:${'<'.repeat(7)} |${'>'.repeat(7)} )`, 'm');

function getTargetFiles() {
  const cliArgs = process.argv.slice(2).filter((arg) => arg !== '--');
  if (cliArgs.length > 0) {
    return cliArgs.filter((f) => f && existsSync(f));
  }
  const out = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' });
  return out
    .split('\0')
    .map((f) => f.trim())
    .filter((f) => f && existsSync(f));
}

function isDisallowedSecretFile(filePath) {
  const name = basename(filePath);
  if (name === '.env.example') return false;
  if (name === '.env' || name.startsWith('.env.')) return true;
  if (name.endsWith('.pem') || name.endsWith('.key')) return true;
  return false;
}

function isLikelyBinary(buf) {
  const sampleLen = Math.min(buf.length, 4096);
  for (let i = 0; i < sampleLen; i += 1) {
    if (buf[i] === 0) return true;
  }
  return false;
}

const files = getTargetFiles();
if (files.length === 0) {
  console.log('check-basic: no files to inspect.');
  process.exit(0);
}

/** @type {string[]} */
const errors = [];

for (const file of files) {
  const st = statSync(file);
  if (!st.isFile()) continue;

  const base = basename(file);

  // 1. Zero-byte files
  if (st.size === 0 && !EMPTY_FILE_EXEMPTIONS.has(base)) {
    errors.push(`Zero-byte tracked file: ${file}`);
  }

  // 2. Disallowed secret/env files
  if (isDisallowedSecretFile(file)) {
    errors.push(`Disallowed secret/env file tracked: ${file}`);
  }

  // 3. Tracked .tsbuildinfo
  if (file.endsWith('.tsbuildinfo')) {
    errors.push(`Disallowed TypeScript buildinfo file tracked: ${file}`);
  }

  // 4. Unresolved git conflict markers in text files
  if (st.size > 0 && st.size <= 5 * 1024 * 1024) {
    const buf = readFileSync(file);
    if (!isLikelyBinary(buf)) {
      const text = buf.toString('utf8');
      if (CONFLICT_MARKER_RE.test(text)) {
        errors.push(`Unresolved merge conflict marker found in: ${file}`);
      }
    }
  }
}

if (errors.length > 0) {
  console.error('❌ check-basic failed:');
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(`✓ check-basic passed (${files.length} file(s) checked).`);
