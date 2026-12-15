// Cabeceras de seguridad, validación de entradas y limitación de tasa.

export function securityHeaders({ enableHsts }) {
  const h = {
    'Content-Security-Policy':
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" + (enableHsts ? '; upgrade-insecure-requests' : ''),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Frame-Options': 'DENY',
  };
  if (enableHsts) h['Strict-Transport-Security'] = 'max-age=63072000; includeSubDomains; preload';
  return h;
}

export function escapeHtml(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Fecha YYYY-MM-DD válida (calendario real) y dentro de ±400 días. */
export function validDate(s, todayIso) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return false;
  if (todayIso) {
    const diff = Math.abs(d - new Date(`${todayIso}T00:00:00Z`)) / 86_400_000;
    if (diff > 400) return false;
  }
  return true;
}

export const validId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(s);

/** Token bucket por IP en memoria (para un solo nodo; en clúster usar Redis o el WAF/CDN). */
export function rateLimiter({ capacity = 60, refillPerSec = 1 } = {}) {
  const buckets = new Map();
  return (key, now = Date.now()) => {
    const b = buckets.get(key) ?? { tokens: capacity, ts: now };
    b.tokens = Math.min(capacity, b.tokens + ((now - b.ts) / 1000) * refillPerSec);
    b.ts = now;
    const allowed = b.tokens >= 1;
    if (allowed) b.tokens -= 1;
    buckets.set(key, b);
    if (buckets.size > 10_000) buckets.delete(buckets.keys().next().value);
    return allowed;
  };
}
