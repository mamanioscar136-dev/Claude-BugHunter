import { defineConfig, devices } from "@playwright/test";

/**
 * Pruebas E2E del panel contra un build de producción real (`next build && next start`)
 * y una base de datos Postgres local. La sesión se crea firmando un JWT HS256 con un
 * secreto exclusivo de pruebas (SUPABASE_JWT_SECRET), igual que haría Supabase Auth.
 */
const PORT = 3100;
const ADMIN = process.env.E2E_DATABASE_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
export const E2E_ENV = {
  DATABASE_URL: ADMIN.replace(/\/[^/]*$/, "/totora_e2e"),
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "e2e-anon-key",
  SUPABASE_JWT_SECRET: "e2e-only-secret-not-used-anywhere-else-0123456789",
  CRON_SECRET: "e2e-cron-secret",
  NEXT_TELEMETRY_DISABLED: "1",
};

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 30_000,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, trace: "off" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: `npx tsx scripts/e2e-db.ts && npx next build && npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/login`,
    timeout: 300_000,
    reuseExistingServer: false,
    env: { ...E2E_ENV, E2E_DATABASE_ADMIN_URL: ADMIN },
  },
});
