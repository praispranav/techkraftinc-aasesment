import { createHash } from 'node:crypto';
import type pg from 'pg';
import { pool } from '../db/pool.js';
import { AppError } from '../shared/errors.js';

export interface Reply {
  status: number;
  body: unknown;
}

/** Lets a handler store its reply in the same transaction as the change it made. */
export type SaveReply = (client: pg.PoolClient, reply: Reply) => Promise<void>;

/**
 * Makes a write safe to retry (double click, flaky network, client timeout).
 *
 * The key is inserted and committed *before* any work, so of two identical requests
 * arriving together only one wins the primary key; the other is told to wait.
 * Later retries get the stored reply back and nothing runs twice.
 */
export async function idempotent(
  userId: string,
  key: string | undefined,
  request: unknown,
  work: (save: SaveReply) => Promise<Reply>,
): Promise<Reply> {
  if (!key || key.length > 100) {
    throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'An Idempotency-Key header is required.');
  }

  const hash = createHash('sha256').update(JSON.stringify(request)).digest('hex');
  const inserted = await pool.query(
    `INSERT INTO idempotency_keys (user_id, key, request_hash) VALUES ($1,$2,$3)
     ON CONFLICT DO NOTHING`,
    [userId, key, hash],
  );

  if (inserted.rowCount === 0) {
    const { rows } = await pool.query(
      'SELECT request_hash, response_status, response_body FROM idempotency_keys WHERE user_id=$1 AND key=$2',
      [userId, key],
    );
    const existing = rows[0];
    if (existing && existing.request_hash !== hash) {
      throw new AppError(422, 'IDEMPOTENCY_KEY_REUSED', 'This key was already used for a different request.');
    }
    if (existing?.response_status) {
      return { status: existing.response_status, body: existing.response_body };
    }
    // No reply yet: either still running, or the process died. Take over only when stale.
    const takeover = await pool.query(
      `UPDATE idempotency_keys SET created_at = now()
       WHERE user_id=$1 AND key=$2 AND response_status IS NULL AND created_at < now() - interval '60 seconds'`,
      [userId, key],
    );
    if (takeover.rowCount === 0) {
      throw new AppError(409, 'REQUEST_IN_PROGRESS', 'Still processing your last request. Please wait a moment.');
    }
  }

  const store = (client: pg.Pool | pg.PoolClient, reply: Reply) =>
    client.query(
      `UPDATE idempotency_keys SET response_status=$3, response_body=$4
       WHERE user_id=$1 AND key=$2 AND response_status IS NULL`,
      [userId, key, reply.status, JSON.stringify(reply.body)],
    );

  try {
    const reply = await work(async (client, r) => void (await store(client, r)));
    await store(pool, reply);
    return reply;
  } catch (error) {
    if (error instanceof AppError) {
      await store(pool, { status: error.status, body: error.toBody() });
    } else {
      // Unknown failure: forget the key so the client can safely try again.
      await pool.query(
        'DELETE FROM idempotency_keys WHERE user_id=$1 AND key=$2 AND response_status IS NULL',
        [userId, key],
      );
    }
    throw error;
  }
}
