/** Precios USD por millón de tokens (entrada, salida). Actualizar si cambian. */
export const PRICING: Record<string, { in: number; out: number }> = {
  // Anthropic
  "claude-opus-5-5": { in: 4, out: 20 },
  "claude-sonnet-5-5": { in: 2, out: 10 },
  "claude-haiku-5-5": { in: 0.1, out: 0.5 },
  "claude-fable-5-2": { in: 8, out: 40 },
  // OpenAI
  "gpt-4o": { in: 2.5, out: 10 },
  "gpt-4o-mini": { in: 0.15, out: 0.6 },
  "gpt-4.1": { in: 2, out: 8 },
  "gpt-4.1-mini": { in: 0.4, out: 1.6 },
  "text-embedding-3-small": { in: 0.02, out: 0 },
  "text-embedding-3-large": { in: 0.13, out: 0 },
};

/** Precio conservador para modelos desconocidos (evita subestimar gastos). */
export const UNKNOWN_MODEL_PRICE = { in: 10, out: 50 };

export function priceFor(model: string) {
  return PRICING[model] ?? UNKNOWN_MODEL_PRICE;
}

export function costUsd(model: string, tokensIn: number, tokensOut: number): number {
  const p = priceFor(model);
  return (tokensIn * p.in + tokensOut * p.out) / 1_000_000;
}

/** Estimación previa (≈4 caracteres por token) para el control de presupuesto. */
export function estimateCost(model: string, inputChars: number, maxOutTokens: number): number {
  return costUsd(model, Math.ceil(inputChars / 4), maxOutTokens);
}

export const AVAILABLE_MODELS: { provider: "openai" | "anthropic"; model: string; label: string }[] = [
  { provider: "anthropic", model: "claude-opus-5-5", label: "Claude Opus 5.5" },
  { provider: "anthropic", model: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
  { provider: "anthropic", model: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
  { provider: "openai", model: "gpt-4.1", label: "GPT-4.1" },
  { provider: "openai", model: "gpt-4o-mini", label: "GPT-4o mini" },
];
