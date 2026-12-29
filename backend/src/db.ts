import pg from 'pg';
import { config } from './config.js';
import { SCHEMA, SEED } from './schema.js';

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  max: 20,
  // Fail fast instead of piling up requests behind a stuck lock.
  statement_timeout: 5000,
  connectionTimeoutMillis: 3000,
});

/** Runs `work` in one transaction. Deadlocks are retried: the transaction had no effect. */
export async function tx<T>(work: (client: pg.PoolClient) => Promise<T>, attempt = 1): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    if ((error as { code?: string }).code === '40P01' && attempt < 3) return tx(work, attempt + 1);
    throw error;
  } finally {
    client.release();
  }
}

/** Creates tables and seeds tickets. Safe when several API instances start together. */
export async function migrate(): Promise<void> {
  await tx(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(727274)');
    await client.query(SCHEMA);
    const { rows } = await client.query('SELECT 1 FROM tickets LIMIT 1');
    if (rows.length === 0) await client.query(SEED);
  });
}
