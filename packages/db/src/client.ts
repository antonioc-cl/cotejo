import pg from 'pg';

export interface TenantScope {
  tenantId: string;
  legalEntityId: string;
}

export interface DbPools {
  runtimePool: pg.Pool;
  adminPool?: pg.Pool;
}

export function createPool(connectionString: string): pg.Pool {
  return new pg.Pool({ connectionString, max: 10 });
}

/**
 * Executes a callback inside a PostgreSQL transaction bound to a specific
 * (tenant_id, legal_entity_id) via transaction-local GUCs (`set_config(..., true)`).
 *
 * When `serializeEntityWrites` is true (default for writes/evaluations), acquires
 * `pg_advisory_xact_lock(hashtextextended(legal_entity_id, 0))` BEFORE any
 * `clock_timestamp()` reads/writes to eliminate the bitemporal `now()` commit-order race.
 */
export async function withTenantTx<T>(
  pool: pg.Pool,
  scope: TenantScope,
  fn: (client: pg.PoolClient) => Promise<T>,
  options: { serializeEntityWrites?: boolean } = {},
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [scope.tenantId]);
    await client.query(`SELECT set_config('app.legal_entity_id', $1, true)`, [
      scope.legalEntityId,
    ]);

    if (options.serializeEntityWrites) {
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
        scope.legalEntityId,
      ]);
    }

    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
