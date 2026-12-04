/**
 * Configuración del servidor. Nunca importar desde componentes cliente:
 * contiene secretos leídos exclusivamente de variables de entorno del backend.
 */
function opt(name: string): string | undefined {
  const v = process.env[name];
  return v && v.trim() !== "" ? v : undefined;
}

export function req(name: string): string {
  const v = opt(name);
  if (!v) throw new Error(`Variable de entorno requerida no definida: ${name}`);
  return v;
}

export const config = {
  get databaseUrl() {
    return req("DATABASE_URL");
  },
  supabaseUrl: opt("NEXT_PUBLIC_SUPABASE_URL"),
  supabaseAnonKey: opt("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
  supabaseJwtSecret: opt("SUPABASE_JWT_SECRET"),
  openaiApiKey: opt("OPENAI_API_KEY"),
  openaiBaseUrl: opt("OPENAI_BASE_URL") ?? "https://api.openai.com/v1",
  compatibleBaseUrl: opt("OPENAI_COMPATIBLE_BASE_URL"),
  compatibleApiKey: opt("OPENAI_COMPATIBLE_API_KEY"),
  anthropicApiKey: opt("ANTHROPIC_API_KEY"),
  githubAppId: opt("GITHUB_APP_ID"),
  githubAppPrivateKey: opt("GITHUB_APP_PRIVATE_KEY")?.replace(/\\n/g, "\n"),
  vercelToken: opt("VERCEL_TOKEN"),
  vercelTeamId: opt("VERCEL_TEAM_ID"),
  cronSecret: opt("CRON_SECRET"),
  workerConcurrency: Number(opt("WORKER_CONCURRENCY") ?? 2),
  workerPollMs: Number(opt("WORKER_POLL_MS") ?? 3000),
  sandboxRuntime: (opt("SANDBOX_RUNTIME") ?? "docker") as "docker" | "disabled",
};

export type Config = typeof config;
