import pg from 'pg';
import { config } from '../config/env.js';

export type DbClient = pg.Pool | pg.PoolClient;

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  max: 20,
  // Fail fast instead of piling up requests behind a stuck lock.
  statement_timeout: 5000,
  connectionTimeoutMillis: 3000,
});

// Without a listener, a dropped idle connection (database restart or failover) kills the process.
pool.on('error', (error) => console.error('Lost an idle database connection:', error.message));

/** Runs `work` in one transaction. Deadlocks (40P01) are retried up to 3 attempts. */
export async function tx<T>(work: (client: pg.PoolClient) => Promise<T>, attempt = 1): Promise<T> {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    // Keep the original error; a connection that cannot roll back is thrown away.
    await client.query('ROLLBACK').catch(() => (broken = true));
    if ((error as { code?: string }).code === '40P01' && attempt < 3) {
      return tx(work, attempt + 1);
    }
    throw error;
  } finally {
    client.release(broken);
  }
}
