import pg from 'pg';
import { readFile } from 'node:fs/promises';

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 3000 });
export async function transaction(work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function migrate() {
  await transaction(async client => {
    await client.query('SELECT pg_advisory_xact_lock(785693)');
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY)');
    const version = '001_marketplace';
    const applied = await client.query('SELECT 1 FROM schema_migrations WHERE version=$1', [version]);
    if (!applied.rowCount) {
      await client.query(await readFile(new URL('../db/' + version + '.sql', import.meta.url), 'utf8'));
      await client.query('INSERT INTO schema_migrations VALUES ($1)', [version]);
    }
  });
}

export class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export function requireRow(result, message = 'Record not found') {
  if (!result.rowCount) throw new Problem(404, message);
  return result.rows[0];
}
