/** Elimina secretos de cualquier texto antes de registrarlo o enviarlo a un modelo. */
const SECRET_PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g,
  /\bsk-(proj-)?[A-Za-z0-9_-]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  /\b(Bearer|token)\s+[A-Za-z0-9._~+/-]{20,}=*/gi,
  /\b(postgres(ql)?):\/\/[^:\s]+:[^@\s]+@/gi,
];

const SECRET_ENV_NAMES = [
  "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_COMPATIBLE_API_KEY", "GITHUB_APP_PRIVATE_KEY",
  "VERCEL_TOKEN", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_JWT_SECRET", "DATABASE_URL", "CRON_SECRET",
];

export function redact(input: string, extraSecrets: string[] = []): string {
  let out = input;
  const known = [
    ...extraSecrets,
    ...SECRET_ENV_NAMES.map((n) => process.env[n]).filter((v): v is string => !!v && v.length >= 8),
  ];
  for (const s of known) out = out.split(s).join("[REDACTED]");
  for (const re of SECRET_PATTERNS) out = out.replace(re, (m) => (m.startsWith("postgres") ? m.replace(/:[^:@]+@$/, ":[REDACTED]@") : "[REDACTED]"));
  return out;
}

export function redactJson<T>(value: T): T {
  return JSON.parse(redact(JSON.stringify(value ?? null))) as T;
}
