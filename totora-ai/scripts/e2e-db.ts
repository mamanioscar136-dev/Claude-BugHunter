/**
 * Prepara una base de datos limpia para las pruebas E2E (Postgres local + shim de auth).
 * Uso: tsx scripts/e2e-db.ts   (lee E2E_DATABASE_ADMIN_URL)
 */
import { Client } from "pg";
import { migrate } from "./migrate";

export const E2E_DB = "totora_e2e";

async function main() {
  const admin = process.env.E2E_DATABASE_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
  const c = new Client({ connectionString: admin });
  await c.connect();
  await c.query(`drop database if exists ${E2E_DB} with (force)`);
  await c.query(`create database ${E2E_DB}`);
  await c.end();
  await migrate(admin.replace(/\/[^/]*$/, `/${E2E_DB}`), true, () => {});
  console.log(`[e2e] base de datos ${E2E_DB} lista`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
