// Juego responsable: verificación de edad declarada, autoexclusión y registro de auditoría.
// IMPORTANTE: la declaración de edad NO es KYC. Un operador con licencia debe verificar identidad
// y edad con un proveedor KYC homologado y consultar el registro nacional de autoexclusión.
import { createHmac, timingSafeEqual, randomUUID } from 'node:crypto';
import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

export const AGE_COOKIE = 'pf_age';
export const EXCL_COOKIE = 'pf_excl';
export const EXCLUSION_PERIODS = { '24h': 1, '7d': 7, '30d': 30, '6m': 182 };

export function sign(value, secret) {
  const mac = createHmac('sha256', secret).update(value).digest('base64url');
  return `${value}.${mac}`;
}

export function verify(signed, secret) {
  if (typeof signed !== 'string') return null;
  const i = signed.lastIndexOf('.');
  if (i <= 0) return null;
  const value = signed.slice(0, i);
  const expected = Buffer.from(sign(value, secret).slice(i + 1));
  const given = Buffer.from(signed.slice(i + 1));
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return value;
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!/^[\w-]{1,64}$/.test(k)) continue;
    try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* cookie malformada: se ignora */ }
  }
  return out;
}

export function cookie(name, value, { maxAge, secure }) {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

/** Estado de cumplimiento de la petición. */
export function complianceState(cookies, secret, now = Date.now()) {
  const age = verify(cookies[AGE_COOKIE], secret) === 'ok';
  const excl = verify(cookies[EXCL_COOKIE], secret);
  const until = excl ? Number(excl) : 0;
  return { ageConfirmed: age, excludedUntil: until > now ? until : null };
}

export function exclusionCookieValue(period, secret, now = Date.now()) {
  const days = EXCLUSION_PERIODS[period];
  if (!days) throw new RangeError('periodo inválido');
  const until = now + days * 86_400_000;
  return { value: sign(String(until), secret), until, maxAge: days * 86_400 };
}

/** Auditoría en JSON Lines: sin datos personales (solo evento, fecha y un id aleatorio). */
export function createAuditLog(dir) {
  const file = join(dir, 'audit.jsonl');
  let ready = mkdir(dir, { recursive: true }).catch(() => {});
  const counters = {};
  return {
    async record(event, detail = {}) {
      counters[event] = (counters[event] ?? 0) + 1;
      await ready;
      await appendFile(file, `${JSON.stringify({ id: randomUUID(), at: new Date().toISOString(), event, ...detail })}\n`).catch(() => {});
    },
    counters: () => ({ ...counters }),
  };
}
