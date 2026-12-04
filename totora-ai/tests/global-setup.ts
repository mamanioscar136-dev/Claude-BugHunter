import { Client } from "pg";
import { migrate } from "../scripts/migrate";

/**
 * Crea una base de datos limpia para las pruebas de integración sobre un
 * Postgres real con pgvector. TEST_DATABASE_ADMIN_URL apunta a la BD "postgres".
 */
export default async function setup() {
  const admin = process.env.TEST_DATABASE_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
  const dbName = "totora_test";
  const c = new Client({ connectionString: admin });
  try {
    await c.connect();
  } catch (e) {
    console.warn(`[tests] Postgres no disponible (${(e as Error).message}); las pruebas de integración se omitirán.`);
    process.env.TOTORA_SKIP_DB = "1";
    return;
  }
  await c.query(`drop database if exists ${dbName} with (force)`);
  await c.query(`create database ${dbName}`);
  await c.end();
  const url = admin.replace(/\/[^/]*$/, `/${dbName}`);
  await migrate(url, true, () => {});
  process.env.DATABASE_URL = url;
}
