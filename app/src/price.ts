import type { Day, Plan } from "./schema";

export const average = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

/** Factor from EUR/MWh to øre/kWh. */
export const orePerKwh = (nokPerEur: number, vat: number) => (nokPerEur / 10) * (1 + vat);

/** The set price when it exists, otherwise the forecast. */
export const bestKnown = (day: Day) => day.actual ?? day.forecast;

export type Window = { hours: number; kwh: number; from: number; to: number };

/** Cheapest run of consecutive hours, or null when it does not fit between `from` and `to`. */
export function cheapestWindow(
  prices: number[],
  { hours, kwh, from, to }: Window,
  factor: number,
): Plan | null {
  let start = -1;
  let lowest = Number.POSITIVE_INFINITY;
  for (let s = from; s + hours <= to; s++) {
    const mean = average(prices.slice(s, s + hours));
    if (mean < lowest) [start, lowest] = [s, mean];
  }
  if (start < 0) return null;
  const nok = (price: number) => (price * factor * kwh) / 100;
  return { start, end: start + hours, cost: nok(lowest), usual: nok(average(prices)) };
}

export type Tone = "cheap" | "normal" | "dear";

/** Each hour against the day's own span. A day with almost level prices has no cheap or dear hours. */
export function hourTones(prices: number[]): Tone[] {
  const low = Math.min(...prices);
  const span = Math.max(...prices) - low;
  const level = span < 0.1 * Math.abs(average(prices));
  return prices.map((p) => {
    if (level || span === 0) return "normal";
    const place = (p - low) / span;
    return place <= 1 / 3 ? "cheap" : place >= 2 / 3 ? "dear" : "normal";
  });
}
