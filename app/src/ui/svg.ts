export const WIDTH = 860;
export const LEFT = 48;
export const RIGHT = 8;
export const TOP = 12;
export const BOTTOM = 30;

/** Round axis values that cover low to high. */
export function ticks(low: number, high: number): number[] {
  const raw = (high - low) / 4 || 1;
  const base = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((k) => k * base).find((s) => s >= raw) ?? raw;
  const first = Math.floor(low / step);
  const last = Math.ceil(high / step);
  return Array.from({ length: last - first + 1 }, (_, i) => (first + i) * step);
}

export function verticalScale(low: number, high: number, height: number) {
  const values = ticks(Math.min(0, low), high);
  const bottom = values[0] ?? 0;
  const top = values.at(-1) ?? 1;
  const y = (v: number) => TOP + (height - TOP - BOTTOM) * (1 - (v - bottom) / (top - bottom));
  return { values, y };
}
