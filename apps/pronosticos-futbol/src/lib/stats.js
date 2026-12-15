// Utilidades estadísticas puras (sin dependencias). Todas las funciones son deterministas.

const LANCZOS = [
  676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
  12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
];

/** Logaritmo de la función gamma (aproximación de Lanczos, error < 1e-13). */
export function lgamma(x) {
  if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lgamma(1 - x);
  x -= 1;
  let a = 0.99999999999980993;
  const t = x + 7.5;
  for (let i = 0; i < LANCZOS.length; i++) a += LANCZOS[i] / (x + i + 1);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

export function poissonPmf(k, lambda) {
  if (k < 0 || !Number.isInteger(k)) return 0;
  if (lambda <= 0) return k === 0 ? 1 : 0;
  return Math.exp(k * Math.log(lambda) - lambda - lgamma(k + 1));
}

/**
 * Binomial negativa parametrizada por media y dispersión r (r→∞ ⇒ Poisson).
 * Var = mean + mean²/r. Útil para córners, tarjetas y saques de banda (sobredispersos).
 */
export function negBinPmf(k, mean, r) {
  if (k < 0 || !Number.isInteger(k)) return 0;
  if (!Number.isFinite(r) || r > 1e6) return poissonPmf(k, mean);
  if (mean <= 0) return k === 0 ? 1 : 0;
  const p = r / (r + mean);
  return Math.exp(lgamma(k + r) - lgamma(r) - lgamma(k + 1) + r * Math.log(p) + k * Math.log(1 - p));
}

/** Distribución discreta truncada y renormalizada: array de probabilidades P(X=k). */
export function distribution(mean, r = Infinity, maxK) {
  const upper = maxK ?? Math.max(15, Math.ceil(mean + 8 * Math.sqrt(mean + (mean * mean) / (Number.isFinite(r) ? r : 1e9)) + 5));
  const out = [];
  let sum = 0;
  for (let k = 0; k <= upper; k++) {
    const p = negBinPmf(k, mean, r);
    out.push(p);
    sum += p;
  }
  return out.map((p) => p / sum);
}

/** P(X > line) para líneas con medio punto (ej. 9.5). */
export function probOver(dist, line) {
  let p = 0;
  for (let k = Math.floor(line) + 1; k < dist.length; k++) p += dist[k];
  return clamp01(p);
}

export function clamp01(x) {
  return Math.min(1, Math.max(0, x));
}

/** Contracción bayesiana hacia la media de la liga: evita conclusiones con pocas muestras. */
export function shrink(sampleMean, n, priorMean, k = 6) {
  if (!Number.isFinite(sampleMean) || n <= 0) return priorMean;
  return (n * sampleMean + k * priorMean) / (n + k);
}

/** Media ponderada por decaimiento temporal. Ignora valores nulos. Devuelve media y n efectivo. */
export function decayedMean(records, field, refDate, halfLifeDays = 120) {
  let wSum = 0;
  let vSum = 0;
  let w2Sum = 0;
  for (const r of records) {
    const v = typeof field === 'function' ? field(r) : r[field];
    if (v === null || v === undefined || !Number.isFinite(v)) continue;
    const days = Math.max(0, (refDate - new Date(r.date)) / 86_400_000);
    const w = Math.pow(0.5, days / halfLifeDays);
    wSum += w;
    w2Sum += w * w;
    vSum += w * v;
  }
  if (wSum === 0) return { mean: NaN, n: 0 };
  // n efectivo de Kish: penaliza muestras dominadas por pocos partidos.
  return { mean: vSum / wSum, n: (wSum * wSum) / w2Sum };
}

export function round(x, d = 3) {
  const f = 10 ** d;
  return Math.round(x * f) / f;
}

/** PRNG determinista (mulberry32) para datos de demostración reproducibles. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function samplePoisson(lambda, rand) {
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= rand();
  } while (p > L);
  return k - 1;
}

export function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
