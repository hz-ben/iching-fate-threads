#!/usr/bin/env node
// @ts-check
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const webDir = path.join(repoRoot, 'apps', 'web');
const drizzleDir = path.join(webDir, 'drizzle');

function resolveDatabaseUrl() {
  if (process.env.DATABASE_URL?.trim()) {
    return process.env.DATABASE_URL.trim();
  }
  const envLocalPath = path.join(webDir, '.env.local');
  if (fs.existsSync(envLocalPath)) {
    const content = fs.readFileSync(envLocalPath, 'utf8');
    const match = content.match(/^DATABASE_URL=(.+)$/m);
    if (match?.[1]) {
      return match[1].trim().replace(/^["']|["']$/g, '');
    }
  }
  return '';
}

const databaseUrl = resolveDatabaseUrl();
if (!databaseUrl) {
  console.error('❌ DATABASE_URL is not set in environment or apps/web/.env.local.');
  process.exit(1);
}

const require = createRequire(path.join(webDir, 'package.json'));
const { Pool } = require('pg');

const sqlFiles = fs
  .readdirSync(drizzleDir)
  .filter((name) => name.endsWith('.sql'))
  .sort();

if (sqlFiles.length === 0) {
  console.log('db-migrate: no SQL migration files found.');
  process.exit(0);
}

const pool = new Pool({ connectionString: databaseUrl });

try {
  for (const file of sqlFiles) {
    const fullPath = path.join(drizzleDir, file);
    const sqlText = fs.readFileSync(fullPath, 'utf8');
    console.log(`▶ Applying ${path.relative(repoRoot, fullPath)}`);
    await pool.query(sqlText);
  }
  console.log(`✓ Applied ${sqlFiles.length} migration file(s) idempotently.`);
} finally {
  await pool.end();
}
