/**
 * Remove the bookmaker's margin with the power method: raise every implied probability to the
 * same exponent until they sum to 1. Long shots lose more than favourites, which matches how
 * bookmakers load their margin better than dividing everything by the total.
 */
export function removeMargin(decimalOdds: number[]): number[] | null {
  if (decimalOdds.length < 2 || decimalOdds.some((o) => !(o > 1) || !Number.isFinite(o))) return null;
  const implied = decimalOdds.map((o) => 1 / o);
  const total = implied.reduce((a, b) => a + b, 0);
  // Below 0.97 or above 1.35 the prices do not belong to one real market.
  if (total < 0.97 || total > 1.35) return null;
  let lo = 0.5;
  let hi = 3;
  for (let i = 0; i < 60; i++) {
    const k = (lo + hi) / 2;
    const sum = implied.reduce((a, p) => a + p ** k, 0);
    if (sum > 1) lo = k;
    else hi = k;
  }
  const k = (lo + hi) / 2;
  const out = implied.map((p) => p ** k);
  const sum = out.reduce((a, b) => a + b, 0);
  return out.map((p) => p / sum);
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}
