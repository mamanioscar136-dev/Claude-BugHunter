// Configuración vía variables de entorno. Nunca se escriben secretos en el código.
import { randomBytes } from 'node:crypto';

const env = process.env;

export function loadConfig(overrides = {}) {
  const cfg = {
    port: Number(env.PORT ?? 3000),
    host: env.HOST ?? '0.0.0.0',
    siteUrl: (env.SITE_URL ?? 'http://localhost:3000').replace(/\/$/, ''),
    timezone: env.APP_TIMEZONE ?? 'America/Lima',
    provider: env.DATA_PROVIDER ?? (env.API_FOOTBALL_KEY ? 'api-football' : 'demo'),
    apiFootballKey: env.API_FOOTBALL_KEY ?? null,
    // Clave para firmar cookies (autoexclusión). Si falta, se genera una efímera y se avisa.
    cookieSecret: env.COOKIE_SECRET ?? null,
    adminToken: env.ADMIN_TOKEN ?? null,
    enableHsts: env.ENABLE_HSTS === 'true',
    helpLineText: env.HELP_LINE_TEXT ?? 'Si el juego deja de ser un entretenimiento, busca ayuda en el servicio oficial de juego responsable de tu país.',
    helpLineUrl: env.HELP_LINE_URL ?? null,
    minAge: Number(env.MIN_AGE ?? 18),
    dataDir: env.DATA_DIR ?? new URL('../data/', import.meta.url).pathname,
    ...overrides,
  };
  if (!cfg.cookieSecret) {
    cfg.cookieSecret = randomBytes(32).toString('hex');
    cfg.cookieSecretEphemeral = true;
  }
  return cfg;
}
