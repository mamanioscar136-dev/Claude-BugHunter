/**
 * Aplica las migraciones de supabase/migrations en orden sobre DATABASE_URL.
 * Uso local/CI. En Supabase gestionado usar `supabase db push`.
 *   --with-shim   aplica antes supabase/local-shim.sql (solo Postgres local)
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";

export async function migrate(databaseUrl: string, withShim: boolean, log = console.log) {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const root = path.resolve(__dirname, "..", "supabase");
    if (withShim) {
      await client.query(readFileSync(path.join(root, "local-shim.sql"), "utf8"));
    }
    await client.query(
      "create table if not exists public._totora_migrations (name text primary key, applied_at timestamptz not null default now())",
    );
    const files = readdirSync(path.join(root, "migrations")).filter((f) => f.endsWith(".sql")).sort();
    for (const f of files) {
      const done = await client.query("select 1 from public._totora_migrations where name = $1", [f]);
      if (done.rowCount) continue;
      await client.query("begin");
      try {
        await client.query(readFileSync(path.join(root, "migrations", f), "utf8"));
        await client.query("insert into public._totora_migrations(name) values ($1)", [f]);
        await client.query("commit");
        log(`migración aplicada: ${f}`);
      } catch (e) {
        await client.query("rollback");
        throw new Error(`Fallo en ${f}: ${(e as Error).message}`);
      }
    }
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL no definido");
    process.exit(1);
  }
  migrate(url, process.argv.includes("--with-shim")).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
