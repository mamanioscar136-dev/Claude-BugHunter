import { Pool, type PoolClient } from "pg";
import type { ConnectionOptions } from "node:tls";
import { config } from "./config";
import { SUPABASE_ROOT_CA_2021 } from "./certs/supabase";

declare global {
  var __totoraPool: Pool | undefined;
}

const SUPABASE_HOST = /(^|\.)supabase\.(co|com)$/i;

/**
 * Conexión y TLS para Postgres, siempre verificando el certificado del servidor.
 * - Supabase (base de datos o pooler): TLS obligatorio, validado contra la raíz de Supabase
 *   (incluida en el código) y el nombre del host. Se quitan los parámetros ssl* de la URL
 *   porque pg los aplicaría por encima de esta configuración (y `sslmode=require` validaría
 *   contra las CA públicas, donde la de Supabase no está).
 * - Otro host con `PG_SSL_CA` (PEM): TLS validado contra esa CA.
 * - Otro host sin `PG_SSL_CA`: lo que diga la URL (`sslmode=verify-full`, etc.) o sin TLS en local.
 * Nunca se desactiva la verificación.
 */
export function connectionConfig(url: string, env: Record<string, string | undefined> = process.env): { connectionString: string; ssl?: ConnectionOptions } {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { connectionString: url };
  }
  const customCa = env.PG_SSL_CA?.trim() || undefined;
  if (SUPABASE_HOST.test(parsed.hostname)) {
    for (const k of ["sslmode", "sslrootcert", "sslcert", "sslkey", "ssl", "uselibpqcompat"]) parsed.searchParams.delete(k);
    return { connectionString: parsed.toString(), ssl: { ca: customCa ?? SUPABASE_ROOT_CA_2021, rejectUnauthorized: true } };
  }
  if (customCa) return { connectionString: url, ssl: { ca: customCa, rejectUnauthorized: true } };
  return { connectionString: url };
}

export function getPool(): Pool {
  if (!globalThis.__totoraPool) {
    globalThis.__totoraPool = new Pool({
      ...connectionConfig(config.databaseUrl),
      max: Number(process.env.PG_POOL_MAX ?? 5),
    });
    // Una conexión inactiva que el servidor corta (reinicio, pooler, red) emite "error" en el pool.
    // Sin este manejador Node lo trata como excepción no capturada y tumba el proceso entero.
    // El pool descarta ese cliente y abre otro en la siguiente consulta.
    globalThis.__totoraPool.on("error", (err) => {
      console.error(`[db] conexión inactiva perdida: ${err.message}`);
    });
  }
  return globalThis.__totoraPool;
}

export type Db = Pick<PoolClient, "query">;

/**
 * Un cliente de transacción solo procesa una consulta a la vez. Esta envoltura
 * encadena las consultas para que `Promise.all([db.query(...), ...])` sea seguro
 * (pg lo trata como obsoleto y dejará de admitirlo).
 */
export function serialized(client: Db): Db {
  let tail: Promise<unknown> = Promise.resolve();
  const query = (...args: unknown[]) => {
    const run = tail.then(() => (client.query as (...a: unknown[]) => Promise<unknown>).apply(client, args));
    tail = run.catch(() => undefined);
    return run;
  };
  return { query: query as Db["query"] };
}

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
    const out = await fn(serialized(client));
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
    const out = await fn(serialized(client));
    await client.query("commit");
    return out;
  } catch (e) {
    await client.query("rollback").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
