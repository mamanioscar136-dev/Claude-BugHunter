// Motor de cuotas: probabilidad ⇄ cuota decimal, margen de la casa y valor esperado.

export function fairOdds(probability) {
  if (!(probability > 0)) return null;
  return Math.round((1 / probability) * 100) / 100;
}

/** Cuotas con margen (overround) aplicado proporcionalmente. margin=0.05 ⇒ 105 %. */
export function oddsWithMargin(probabilities, margin = 0.05) {
  return probabilities.map((p) => (p > 0 ? Math.round((1 / (p * (1 + margin))) * 100) / 100 : null));
}

/** Probabilidades implícitas sin margen (normalización básica) a partir de cuotas de mercado. */
export function impliedProbabilities(odds) {
  const raw = odds.map((o) => (o > 1 ? 1 / o : 0));
  const total = raw.reduce((a, b) => a + b, 0);
  return { probabilities: raw.map((r) => (total ? r / total : 0)), overround: total - 1 };
}

/** Valor esperado por unidad apostada: p·(cuota−1) − (1−p). Positivo ⇒ la cuota paga más que el modelo. */
export function expectedValue(probability, decimalOdds) {
  if (!(decimalOdds > 1)) return null;
  return probability * (decimalOdds - 1) - (1 - probability);
}
