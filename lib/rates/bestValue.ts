/**
 * lib/rates/bestValue.ts
 *
 * Which rate gets the "Best value" mark on the results (docs/uiUxReview.md 7.2,
 * decision D9). Exactly one card carries it, so the eye has somewhere to land.
 *
 * The rule: every day slower than the fastest rate on the lane counts as
 * BEST_VALUE_DAY_PENALTY of the price, and the lowest adjusted price wins. So a
 * rate 4% dearer but two days quicker beats the cheapest, while a rate twice
 * the price for one day saved does not. A rate with no transit time is treated
 * as two days slower than the slowest known one, so it can still win on price
 * but never on a speed it has not promised.
 *
 * Display only: it never changes what is quoted or booked.
 */

export const BEST_VALUE_DAY_PENALTY = 0.03;

type Rate = { totalWithTax: number; tatDays: number };

export function pickBestValue<T extends Rate>(quotes: readonly T[]): T | null {
  if (quotes.length < 2) return null;

  const known = quotes.map((q) => q.tatDays).filter((d) => d > 0);
  const fastest = known.length ? Math.min(...known) : 0;
  const unknownTat = known.length ? Math.max(...known) + 2 : 0;

  let best: T | null = null;
  let bestScore = Infinity;
  for (const q of quotes) {
    const tat = q.tatDays > 0 ? q.tatDays : unknownTat;
    const score = q.totalWithTax * (1 + BEST_VALUE_DAY_PENALTY * (tat - fastest));
    if (score < bestScore) {
      best = q;
      bestScore = score;
    }
  }
  return best;
}
