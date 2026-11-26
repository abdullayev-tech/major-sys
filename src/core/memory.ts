/*
 * Turns one answer into a memory update.
 *
 * Three signals per card and direction:
 *   1. Memory   – FSRS stability / recall probability (can you get it at all?)
 *   2. Fluency  – how fast you get it (is it automatic?)
 *   3. Errors   – recent misses, confusions, over-confidence
 *
 * The rating the model receives is not always the button you pressed:
 * a slow "Easy" is counted as "Good", an instant "Easy" gets a bonus,
 * Picture → Number answers are graded objectively by correctness + speed.
 * Both the pressed button (raw) and the effective rating are logged.
 */
import { retrievability, scheduleDays, step } from './fsrs';
import type { Dir, Facet, Input, Rating, Review, Speed } from './types';
import { DAY } from './types';

/** "Fast" recall time per input style. Around this you are fluent. */
export const FAST_MS: Record<Input, number> = { flip: 1500, keypad: 2000, choice: 2000 };
const LN_TOP = Math.log(0.5); // ≤ half the fast time → fluency 100 %
const LN_BOTTOM = Math.log(4); // ≥ 4× the fast time → fluency 0 %

export function blankFacet(n: string, dir: Dir): Facet {
  return {
    id: `${n}:${dir}`, n, dir, reps: 0, lapses: 0, s: 0, d: 0, last: 0, due: 0, ok: 0, ng: 0,
    latEwma: 0, latN: 0, lastMs: 0, instaN: 0, instaOk: 0, recent: [], easyMiss: 0, easyN: 0, lastRaw: 0, conf: {},
  };
}

export interface Answer {
  session: string;
  n: string;
  dir: Dir;
  speed: Speed;
  input: Input;
  pos: number;
  repeat: number;
  shownAt: number;
  actAt: number;
  ratedAt: number;
  limitMs: number;
  timedOut: boolean;
  answer: string;
  correct: boolean;
  raw: number; // 1..4 pressed, 0 automatic
}

export interface Decision { rating: Rating; reason: string; bonus: number }

export function decideRating(a: Answer): Decision {
  const fast = FAST_MS[a.input];
  const ms = a.actAt - a.shownAt;
  if (a.timedOut) return { rating: 1, reason: 'timeout', bonus: 1 };
  if (a.input === 'flip') {
    if (a.speed === 'insta') {
      if (!a.correct) return { rating: 1, reason: 'missed', bonus: 1 };
      return ms <= a.limitMs * 0.5 ? { rating: 4, reason: 'insta-fast', bonus: 1 } : { rating: 3, reason: 'insta', bonus: 1 };
    }
    const raw = Math.min(4, Math.max(1, a.raw)) as Rating;
    if (raw === 4 && ms > 4 * fast) return { rating: 3, reason: 'easy-but-slow', bonus: 1 };
    if (raw === 3 && ms > 10 * fast) return { rating: 2, reason: 'good-but-very-slow', bonus: 1 };
    if (raw === 4 && ms <= fast) return { rating: 4, reason: 'easy-instant', bonus: 1.2 };
    return { rating: raw, reason: 'self', bonus: 1 };
  }
  if (!a.correct) return { rating: 1, reason: 'wrong', bonus: 1 };
  if (ms <= fast) return { rating: 4, reason: 'fast', bonus: 1 };
  if (ms <= 3 * fast) return { rating: 3, reason: 'ok', bonus: 1 };
  return { rating: 2, reason: 'slow', bonus: 1 };
}

/** ln(recall / fast) for the fluency average, or null when the answer says nothing about speed. */
export function latencySample(a: Answer): number | null {
  const fast = FAST_MS[a.input];
  if (a.timedOut) return Math.log((Math.max(a.limitMs, fast) * 1.5) / fast);
  if (!a.correct) return null;
  const ms = Math.min(20_000, Math.max(150, a.actAt - a.shownAt));
  return Math.log(ms / fast);
}

export function fluency(f: Facet | undefined): number | null {
  if (!f || !f.latN) return null;
  return clamp01((LN_BOTTOM - f.latEwma) / (LN_BOTTOM - LN_TOP));
}

/** Typical recall time in ms implied by the fluency average. */
export function typicalMs(f: Facet): number {
  const input: Input = f.dir === 'n2i' ? 'flip' : 'keypad';
  return Math.round(Math.exp(f.latEwma) * FAST_MS[input]);
}

export interface Tuning { k: number; retention: number; maxIvDays: number }

export function applyAnswer(prev: Facet, a: Answer, t: Tuning): { facet: Facet; review: Review } {
  const dec = decideRating(a);
  const had = prev.reps > 0 && prev.s > 0;
  const st = step(had ? { s: prev.s, d: prev.d, last: prev.last } : null, dec.rating, a.ratedAt, t.k);
  const s = st.s * dec.bonus;
  const ivDays = scheduleDays(s, t.k, t.retention, t.maxIvDays, `${prev.id}:${prev.reps}`);
  const f: Facet = { ...prev, recent: prev.recent.slice(), conf: { ...prev.conf } };
  const lastEff = prev.recent[prev.recent.length - 1] ?? 0;

  f.reps++;
  if (dec.rating === 1 && had && lastEff >= 2) f.lapses++;
  if (dec.rating >= 2) f.ok++; else f.ng++;
  f.s = s;
  f.d = st.d;
  f.last = a.ratedAt;
  f.due = a.ratedAt + ivDays * DAY;
  f.lastMs = a.actAt - a.shownAt;
  if (a.speed === 'insta') { f.instaN++; if (dec.rating >= 2) f.instaOk++; }
  const x = latencySample(a);
  if (x !== null) { f.latEwma = f.latN ? 0.65 * f.latEwma + 0.35 * x : x; f.latN++; }
  f.recent.push(dec.rating);
  if (f.recent.length > 12) f.recent.shift();
  if (prev.lastRaw === 4) { f.easyN++; if (dec.rating === 1) f.easyMiss++; }
  if (a.raw) f.lastRaw = a.raw;
  if (a.dir === 'i2n' && !a.correct && /^\d\d$/.test(a.answer) && a.answer !== a.n) {
    f.conf[a.answer] = (f.conf[a.answer] || 0) + 1;
  }

  const when = new Date(a.ratedAt);
  const review: Review = {
    ts: a.ratedAt, session: a.session, n: a.n, dir: a.dir, speed: a.speed, input: a.input, pos: a.pos, repeat: a.repeat,
    shownAt: a.shownAt, actAt: a.actAt, ratedAt: a.ratedAt,
    recallMs: Math.round(a.actAt - a.shownAt), decideMs: Math.round(a.ratedAt - a.actAt),
    limitMs: a.limitMs, timedOut: a.timedOut, answer: a.answer, correct: a.correct,
    raw: a.raw, rating: dec.rating, reason: dec.reason,
    elapsedDays: round(st.elapsed, 4), rBefore: round(st.r, 4),
    sBefore: round(prev.s, 4), dBefore: round(prev.d, 3), sAfter: round(s, 4), dAfter: round(st.d, 3),
    ivDays: round(ivDays, 4), dueAfter: Math.round(f.due), k: t.k,
    hour: when.getHours(), weekday: when.getDay(),
  };
  return { facet: f, review };
}

/** Rebuild a facet from scratch by replaying its reviews (after the algorithm or k changes). */
export function replay(n: string, dir: Dir, reviews: Review[], t: Tuning): Facet {
  let f = blankFacet(n, dir);
  for (const r of reviews) {
    const a: Answer = {
      session: r.session, n, dir, speed: r.speed, input: r.input, pos: r.pos, repeat: r.repeat,
      shownAt: r.shownAt, actAt: r.actAt, ratedAt: r.ratedAt, limitMs: r.limitMs, timedOut: r.timedOut,
      answer: r.answer, correct: r.correct, raw: r.raw,
    };
    f = applyAnswer(f, a, t).facet;
  }
  return f;
}

/* ---------- how well is it known ---------- */

export function recallNow(f: Facet | undefined, now: number, k: number): number | null {
  if (!f || !f.reps || f.s <= 0) return null;
  return retrievability((now - f.last) / DAY, f.s * k);
}

/**
 * 0..100 strength of one direction:
 *   40 % recall chance now + 20 % recall chance in 14 days (a card learned yesterday
 *   is not as strong as one that has held for months, even if both are fresh now)
 *   25 % speed, 15 % recent accuracy.
 */
export function facetScore(f: Facet | undefined, now: number, k: number): number | null {
  const r = recallNow(f, now, k);
  if (r === null || !f) return null;
  const r14 = recallNow(f, now + 14 * DAY, k) ?? 0;
  const fl = fluency(f) ?? 0.5;
  const rec = f.recent.slice(-8);
  let wsum = 0;
  let miss = 0;
  rec.forEach((g, i) => { const w = i + 1; wsum += w; if (g === 1) miss += w; });
  const fail = wsum ? miss / wsum : 0;
  return Math.round(100 * (0.4 * r + 0.2 * r14 + 0.25 * fl + 0.15 * (1 - fail)));
}

export type Level = 'new' | 'shaky' | 'learning' | 'solid' | 'mastered';

export interface CardKnow {
  score: number | null;  // combined 0..100
  n2i: number | null;
  i2n: number | null;
  level: Level;
  minS: number;
  r: number | null;      // lowest recall probability now
}

export function cardKnow(n: string, facets: Record<string, Facet>, now: number, k: number): CardKnow {
  const a = facets[`${n}:n2i`];
  const b = facets[`${n}:i2n`];
  const sa = facetScore(a, now, k);
  const sb = facetScore(b, now, k);
  const seen = [sa, sb].filter((x): x is number => x !== null);
  const ra = recallNow(a, now, k);
  const rb = recallNow(b, now, k);
  const rs = [ra, rb].filter((x): x is number => x !== null);
  if (!seen.length) return { score: null, n2i: null, i2n: null, level: 'new', minS: 0, r: null };
  const score = seen.length === 2 ? Math.round(0.6 * Math.min(...seen) + 0.4 * Math.max(...seen)) : seen[0];
  const ss = [a, b].filter((f) => f && f.reps).map((f) => f!.s);
  const minS = Math.min(...ss);
  return { score, n2i: sa, i2n: sb, level: levelOf(score, minS), minS, r: rs.length ? Math.min(...rs) : null };
}

export function levelOf(score: number | null, s: number): Level {
  if (score === null) return 'new';
  if (score < 50) return 'shaky';
  if (score < 70 || s < 7) return 'learning';
  if (score < 85 || s < 21) return 'solid';
  return 'mastered';
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const round = (x: number, p: number) => Math.round(x * 10 ** p) / 10 ** p;
