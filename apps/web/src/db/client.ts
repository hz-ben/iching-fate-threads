import { Pool as NeonPool } from '@neondatabase/serverless';
import { drizzle as drizzleNeon } from 'drizzle-orm/neon-serverless';
import { drizzle as drizzlePg, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

export type DbClient = NodePgDatabase<typeof schema>;
export type DbDriverMode = 'postgres_tcp' | 'neon_http' | 'memory';

const g = globalThis as unknown as {
  __ichingPgPools?: Map<string, Pool>;
  __ichingNeonPools?: Map<string, NeonPool>;
};

function getPgPool(url: string): Pool {
  if (!g.__ichingPgPools) {
    g.__ichingPgPools = new Map();
  }
  let pool = g.__ichingPgPools.get(url);
  if (!pool) {
    pool = new Pool({
      connectionString: url,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
    g.__ichingPgPools.set(url, pool);
  }
  return pool;
}

function getNeonPool(url: string): NeonPool {
  if (!g.__ichingNeonPools) {
    g.__ichingNeonPools = new Map();
  }
  let pool = g.__ichingNeonPools.get(url);
  if (!pool) {
    pool = new NeonPool({ connectionString: url });
    g.__ichingNeonPools.set(url, pool);
  }
  return pool;
}

export function getDbDriverMode(urlOverride?: string): DbDriverMode {
  const url = (urlOverride ?? process.env.DATABASE_URL ?? '').trim();
  if (!url) return 'memory';

  if (process.env.DATABASE_DRIVER?.trim().toLowerCase() === 'neon') {
    return 'neon_http';
  }
  try {
    const parsed = new URL(url);
    if (/\.neon\.tech$/i.test(parsed.hostname)) {
      return 'neon_http';
    }
  } catch {
    // Non-URL connection strings default to standard postgres_tcp
  }
  return 'postgres_tcp';
}

let cachedUrl = '';
let cachedDb: DbClient | null = null;

export function getDb(): DbClient | null {
  const url = process.env.DATABASE_URL?.trim() ?? '';
  if (!url) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('DATABASE_URL is required in production.');
    }
    cachedUrl = '';
    cachedDb = null;
    return null;
  }

  if (cachedDb && cachedUrl === url) {
    return cachedDb;
  }

  const mode = getDbDriverMode(url);
  if (mode === 'neon_http') {
    // Use Neon WebSocket Pool driver so interactive db.transaction(...) behaves identically to postgres_tcp.
    const neonPool = getNeonPool(url);
    cachedDb = drizzleNeon(neonPool, { schema }) as unknown as DbClient;
  } else {
    const pool = getPgPool(url);
    cachedDb = drizzlePg(pool, { schema });
  }
  cachedUrl = url;
  return cachedDb;
}
