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

function loadPgPool() {
  const candidates = [
    path.join(repoRoot, 'node_modules', '.bun', 'node_modules', 'package.json'),
    path.join(webDir, 'package.json'),
    path.join(repoRoot, 'package.json'),
  ];
  for (const anchor of candidates) {
    try {
      const req = createRequire(anchor);
      const mod = req('pg');
      if (mod?.Pool) return mod.Pool;
    } catch {
      // try next resolution anchor
    }
  }
  throw new Error('Unable to resolve pg module from standalone or workspace node_modules.');
}

const Pool = loadPgPool();

const sqlFiles = fs
  .readdirSync(drizzleDir)
  .filter((name) => name.endsWith('.sql'))
  .sort();

if (sqlFiles.length === 0) {
  console.log('db-migrate: no SQL migration files found.');
  process.exit(0);
}

const pool = new Pool({ connectionString: databaseUrl });
const MIGRATION_ADVISORY_LOCK_KEY = 73241901;

const client = await pool.connect();
let lockHeld = false;
try {
  await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_ADVISORY_LOCK_KEY]);
  lockHeld = true;
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  const { rows: appliedRows } = await client.query('SELECT filename FROM schema_migrations');
  const appliedSet = new Set(appliedRows.map((r) => r.filename));

  let newlyApplied = 0;
  for (const file of sqlFiles) {
    if (appliedSet.has(file)) {
      console.log(`↷ Skipping already-applied ${file}`);
      continue;
    }
    const fullPath = path.join(drizzleDir, file);
    const sqlText = fs.readFileSync(fullPath, 'utf8');
    console.log(`▶ Applying ${path.relative(repoRoot, fullPath)}`);
    await client.query(sqlText);
    await client.query(
      'INSERT INTO schema_migrations (filename) VALUES ($1) ON CONFLICT (filename) DO NOTHING',
      [file],
    );
    newlyApplied += 1;
  }
  console.log(`✓ Migration complete (${newlyApplied} newly applied, ${sqlFiles.length} total).`);
} finally {
  if (lockHeld) {
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_ADVISORY_LOCK_KEY]).catch(() => {});
  }
  client.release();
  await pool.end();
}
