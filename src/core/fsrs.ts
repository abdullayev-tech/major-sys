/*
 * FSRS-5 (Free Spaced Repetition Scheduler), the model used by modern Anki.
 *
 * Each facet has two numbers:
 *   S  stability  – days until recall probability falls to 90 %
 *   D  difficulty – 1 (easy) .. 10 (hard), how much S grows per success
 * Recall probability after t days:  R(t) = (1 + F·t/S)^-0.5
 *
 * On top of plain FSRS this app adds a personal factor k: if your memory
 * holds longer (or shorter) than the population average, every S is
 * stretched by k when predicting R. k is fitted from your own review log
 * (see fitK below).
 *
 * Same-day reviews (cramming, weak-spot drills) use the short-term rule,
 * damped by S^-0.1 (the FSRS-6 shape) so drilling a card ten times in an
 * afternoon cannot fake a month of memory.
 */
import type { Rating } from './types';

export const W = [
  0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192,
  1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621,
];
export const DECAY = -0.5;
export const FACTOR = 19 / 81; // makes R(S) = 0.9
const SHORT_DAMP = 0.1;
const S_MIN = 0.01;
const S_MAX = 36500;

const clampD = (d: number) => Math.min(10, Math.max(1, d));
const clampS = (s: number) => Math.min(S_MAX, Math.max(S_MIN, s));

export function retrievability(elapsedDays: number, s: number): number {
  if (s <= 0) return 0;
  return Math.pow(1 + (FACTOR * Math.max(0, elapsedDays)) / s, DECAY);
}

/** Days until R falls to `r`. */
export function intervalFor(s: number, r: number): number {
  return (s / FACTOR) * (Math.pow(r, 1 / DECAY) - 1);
}

export const initS = (g: Rating) => W[g - 1];
export const initD = (g: Rating) => clampD(W[4] - Math.exp(W[5] * (g - 1)) + 1);

export function nextD(d: number, g: Rating): number {
  const delta = -W[6] * (g - 3);
  const damped = d + (delta * (10 - d)) / 9; // linear damping: moves less near 10
  return clampD(W[7] * initD(4) + (1 - W[7]) * damped); // mean reversion
}

export function recallS(d: number, s: number, r: number, g: Rating): number {
  const hard = g === 2 ? W[15] : 1;
  const easy = g === 4 ? W[16] : 1;
  const inc = Math.exp(W[8]) * (11 - d) * Math.pow(s, -W[9]) * (Math.exp((1 - r) * W[10]) - 1);
  return s * (1 + inc * hard * easy);
}

export function forgetS(d: number, s: number, r: number): number {
  const f = W[11] * Math.pow(d, -W[12]) * (Math.pow(s + 1, W[13]) - 1) * Math.exp((1 - r) * W[14]);
  return Math.min(s, f);
}

export function shortS(s: number, g: Rating): number {
  let inc = Math.exp(W[17] * (g - 3 + W[18])) * Math.pow(s, -SHORT_DAMP);
  if (g >= 3) inc = Math.max(1, inc);
  return s * inc;
}

export interface MemState { s: number; d: number; last: number }
export interface Step { s: number; d: number; r: number; elapsed: number }

/**
 * One review. `prev` null = first ever review. `k` stretches S for R.
 * Returns the new S/D and the R the model predicted just before the answer.
 */
export function step(prev: MemState | null, g: Rating, now: number, k = 1): Step {
  if (!prev || prev.s <= 0) return { s: initS(g), d: initD(g), r: -1, elapsed: -1 };
  const elapsed = Math.max(0, (now - prev.last) / 86_400_000);
  const r = retrievability(elapsed, prev.s * k);
  let s: number;
  if (elapsed < 1) s = shortS(prev.s, g);
  else if (g === 1) s = forgetS(prev.d, prev.s, r);
  else s = recallS(prev.d, prev.s, r, g);
  return { s: clampS(s), d: nextD(prev.d, g), r, elapsed };
}

/** Next interval in days for a stability, with deterministic fuzz so cards don't clump. */
export function scheduleDays(s: number, k: number, retention: number, maxIv: number, seed: string): number {
  let iv = intervalFor(s * k, retention);
  if (iv > 2.5) {
    let h = 2166136261;
    for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
    const u = ((h >>> 0) % 10000) / 10000; // 0..1
    iv *= 1 + (u - 0.5) * 0.1; // ±5 %
  }
  return Math.min(maxIv, Math.max(iv, 1 / 144)); // at least 10 minutes
}

/**
 * Fit the personal factor k by maximum likelihood on long-term reviews
 * (≥ 1 day since the previous one). Shrunk toward 1 when data is thin.
 */
export interface FitRow { elapsed: number; s: number; ok: boolean }
export function fitK(rows: FitRow[]): { k: number; n: number; raw: number } {
  const data = rows.filter((x) => x.elapsed >= 1 && x.s > 0);
  const n = data.length;
  if (n < 30) return { k: 1, n, raw: 1 };
  let best = 1;
  let bestLoss = Infinity;
  for (let k = 0.3; k <= 4.0001; k += 0.02) {
    let loss = 0;
    for (const x of data) {
      const p = Math.min(0.999, Math.max(0.001, retrievability(x.elapsed, x.s * k)));
      loss -= x.ok ? Math.log(p) : Math.log(1 - p);
    }
    if (loss < bestLoss) { bestLoss = loss; best = k; }
  }
  const w = n / (n + 150); // shrinkage toward population average
  const k = Math.exp(Math.log(best) * w);
  return { k: Math.round(k * 100) / 100, n, raw: Math.round(best * 100) / 100 };
}
