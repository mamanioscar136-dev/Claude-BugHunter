import { Pool, type PoolClient } from "pg";
import { config } from "./config";

declare global {
  // eslint-disable-next-line no-var
  var __totoraPool: Pool | undefined;
}

export function getPool(): Pool {
  if (!globalThis.__totoraPool) {
    globalThis.__totoraPool = new Pool({
      connectionString: config.databaseUrl,
      max: Number(process.env.PG_POOL_MAX ?? 5),
      ssl: /sslmode=require|supabase\.(co|com)/.test(config.databaseUrl) ? { rejectUnauthorized: false } : undefined,
    });
  }
  return globalThis.__totoraPool;
}

export type Db = Pick<PoolClient, "query">;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Ejecuta fn en una transacción con el rol `authenticated` y los claims del
 * usuario, exactamente como PostgREST: las políticas RLS se aplican.
 */
export async function withUser<T>(userId: string, fn: (db: Db) => Promise<T>, pool: Pool = getPool()): Promise<T> {
  if (!UUID_RE.test(userId)) throw new Error("userId inválido");
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("set local role authenticated");
    await client.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: userId, role: "authenticated" }),
    ]);
    const out = await fn(client);
    await client.query("commit");
    return out;
  } catch (e) {
    await client.query("rollback").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** Transacción con privilegios de servicio (worker / tareas internas). Filtrar siempre por owner. */
export async function withService<T>(fn: (db: Db) => Promise<T>, pool: Pool = getPool()): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const out = await fn(client);
    await client.query("commit");
    return out;
  } catch (e) {
    await client.query("rollback").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
