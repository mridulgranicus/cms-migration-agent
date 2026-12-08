import { postgres, type PostgresQuery } from "@flue/postgres";
import type { PersistenceAdapter } from "@flue/runtime/adapter";
import { sqlite } from "@flue/runtime/node";
import { Pool } from "pg";

import { getAppConfig } from "@cms-migrator/flue-engine";

export function createPersistence(): PersistenceAdapter {
  const cfg = getAppConfig();
  if (cfg.databaseUrl) {
    const pool = new Pool({ connectionString: cfg.databaseUrl });
    return postgres({
      query: async (text, params) => (await pool.query(text, params as unknown[])).rows,
      transaction: async <T>(fn: (tx: { query: PostgresQuery }) => Promise<T>): Promise<T> => {
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          const result = await fn({
            query: async (text, params) => (await client.query(text, params as unknown[])).rows,
          });
          await client.query("COMMIT");
          return result;
        } catch (err) {
          await client.query("ROLLBACK");
          throw err;
        } finally {
          client.release();
        }
      },
      close: () => pool.end(),
    });
  }

  return sqlite(":memory:");
}

export default createPersistence();
