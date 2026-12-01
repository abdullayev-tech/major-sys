/*
 * Speed Numbers (the Numbers tab), pure functions: scoring by competition rules, and reading the
 * action logs back into per-pair facts: which pairs get written wrong, which ones slow you down
 * while memorising and while writing. Persistence lives in store.ts.
 *
 *   sheet     rows of 40 digits, read in groups of 4 = one journey stop = two pictures
 *   finger    the highlighted group; each move is logged, so the time on every stop is known
 *   scoring   a clean row is 40 points, one mistake (or gap) 20, two or more 0;
 *             the last row counts only what was written (all right = that many, one mistake = half)
 */
import type { SheetRun } from './types';

export const ROW = 40;
export const GROUP = 4;
export const ROW_CHOICES = [1, 2, 5, 10];
export const MIN_CHOICES = [1, 2, 5];
/** A stop looked at longer than this was an interruption, not thinking. */
const CAP_MS = 30_000;
/** A stop passed faster than this was skipped over, not read. */
const SKIP_MS = 250;
const BLANK = '_';

export const JOURNEY_EXAMPLE = ['Eshik', 'Poyabzal javoni', "Ko'zgu", 'Kalit ilgichi', 'Divan', 'Televizor', 'Deraza', 'Gilam', 'Kitob javoni', 'Stol', 'Muzlatgich', 'Gaz plita', 'Rakovina', 'Choynak', 'Vannaxona eshigi', 'Kir mashina', 'Krovat', 'Yostiq', 'Shkaf', 'Balkon'];

export function newDigits(n: number, rnd = Math.random): string {
  let d = '';
  for (let i = 0; i < n; i++) d += Math.floor(rnd() * 10);
  return d;
}

export const blankAnswer = (n: number) => BLANK.repeat(n);
const isBlank = (c: string | undefined) => !c || c === BLANK || c === ' ';
/** Cells up to the last one written. */
export const writtenUpTo = (answer: string) => { for (let i = answer.length - 1; i >= 0; i--) if (!isBlank(answer[i])) return i + 1; return 0; };

export interface RowScore { r: number; upto: number; err: number; pts: number }

/** Competition scoring of a written sheet. */
export function scoreSheet(digits: string, answer: string): { rows: RowScore[]; score: number; right: number; written: number } {
  const rows: RowScore[] = [];
  const end = writtenUpTo(answer);
  const last = end ? Math.floor((end - 1) / ROW) : -1;
  for (let r = 0; r <= last; r++) {
    const upto = r === last ? end - r * ROW : ROW;
    let err = 0;
    for (let i = r * ROW; i < r * ROW + upto; i++) if (answer[i] !== digits[i]) err++;
    rows.push({ r, upto, err, pts: err === 0 ? upto : err === 1 ? Math.ceil(upto / 2) : 0 });
  }
  let right = 0;
  let written = 0;
  for (let i = 0; i < answer.length; i++) if (!isBlank(answer[i])) { written++; if (answer[i] === digits[i]) right++; }
  return { rows, score: rows.reduce((a, x) => a + x.pts, 0), right, written };
}

/** Pairs written wrong in the part that was written: "78>79", "78>__" for a gap. */
export function wrongPairs(digits: string, answer: string): string[] {
  const out: string[] = [];
  const end = writtenUpTo(answer);
  for (let i = 0; i + 1 < end; i += 2) {
    const want = digits.slice(i, i + 2);
    const got = answer.slice(i, i + 2);
    if (got !== want) out.push(`${want}>${got}`);
  }
  return out;
}

export interface GroupTimes { first: number[]; total: number[]; visits: number[]; last: number; moves: number }

/**
 * Time on each group of 4 from the finger log. `first` is the first visit (reading it and placing
 * the two pictures); coming back later counts in `total` and `visits`. `last` is where the finger
 * stood when memorising ended: that stop's time includes deciding to stop, so it isn't used for pace.
 */
export function groupTimes(log: [number, number][], groups: number): GroupTimes {
  const first = new Array(groups).fill(0);
  const total = new Array(groups).fill(0);
  const visits = new Array(groups).fill(0);
  const seen = new Set<number>();
  let last = -1;
  let moves = 0;
  for (let i = 0; i < log.length; i++) {
    const [t, g] = log[i];
    if (g < 0 || g >= groups) continue;
    last = g;
    if (i > 0) moves++;
    visits[g]++;
    const next = log[i + 1];
    if (!next) continue;
    const d = next[0] - t;
    total[g] += d;
    if (!seen.has(g)) { first[g] = d; seen.add(g); }
  }
  return { first, total, visits, last, moves };
}

/** For each cell, how long its (last) digit took to come: time since the key before it. */
export function cellTimes(log: [number, number, string][], cells: number): number[] {
  const out = new Array(cells).fill(0);
  for (let i = 0; i < log.length; i++) {
    const [t, c, k] = log[i];
    if (!/^\d$/.test(k) || c < 0 || c >= cells) continue;
    out[c] = t - (i ? log[i - 1][0] : 0);
  }
  return out;
}

export interface PairStat {
  n: string;
  seen: number;          // times it was on the written part of a sheet
  miss: number;          // ...written wrong or left blank
  misses: string[];      // what was written instead
  paceMs: number | null; // estimated share of a stop's time this picture takes while memorising
  paceN: number;         // stops behind that estimate
  recallMs: number | null; // average time to write it back
  recallN: number;
}

/** Runs whose numbers can be trusted for pace and misses. */
const usable = (r: SheetRun) => r.recallAt > 0 && r.endedAt > 0;

/**
 * Per-pair facts over many sheets. Memorising time is measured per stop (two pairs), so each
 * pair's own share is estimated: stop time ≈ pace(first pair) + pace(second pair), solved over
 * all stops (each pair meets many different partners, so its own slowness stands out).
 */
export function pairStats(runs: SheetRun[], since = 0): Record<string, PairStat> {
  const st: Record<string, PairStat> = {};
  const get = (n: string) => (st[n] ??= { n, seen: 0, miss: 0, misses: [], paceMs: null, paceN: 0, recallMs: null, recallN: 0 });
  const obs: { a: string; b: string; ms: number }[] = [];
  const rec: Record<string, number[]> = {};
  for (const r of runs) {
    if (!usable(r) || r.startedAt < since) continue;
    const end = writtenUpTo(r.answer);
    for (let i = 0; i + 1 < end; i += 2) {
      const p = get(r.digits.slice(i, i + 2));
      p.seen++;
      const got = r.answer.slice(i, i + 2);
      if (got !== p.n) { p.miss++; p.misses.push(got); }
    }
    const groups = r.digits.length / GROUP;
    const gt = groupTimes(r.memLog, groups);
    if (gt.moves >= 2) {
      for (let g = 0; g < groups; g++) {
        const ms = gt.first[g];
        if (g === gt.last || ms < SKIP_MS) continue;
        obs.push({ a: r.digits.slice(g * 4, g * 4 + 2), b: r.digits.slice(g * 4 + 2, g * 4 + 4), ms: Math.min(ms, CAP_MS) });
      }
    }
    const ct = cellTimes(r.recallLog, r.digits.length);
    for (let i = 0; i + 1 < end; i += 2) {
      if (r.answer.slice(i, i + 2) !== r.digits.slice(i, i + 2) || !ct[i] || !ct[i + 1]) continue;
      (rec[r.digits.slice(i, i + 2)] ??= []).push(Math.min(ct[i] + ct[i + 1], CAP_MS));
    }
  }
  if (obs.length) {
    const t: Record<string, number> = {};
    const n: Record<string, number> = {};
    for (const o of obs) { t[o.a] ??= o.ms / 2; t[o.b] ??= o.ms / 2; n[o.a] = (n[o.a] || 0) + 1; if (o.b !== o.a) n[o.b] = (n[o.b] || 0) + 1; }
    for (let it = 0; it < 30; it++) {
      const sum: Record<string, number> = {};
      const cnt: Record<string, number> = {};
      const add = (p: string, v: number) => { sum[p] = (sum[p] || 0) + v; cnt[p] = (cnt[p] || 0) + 1; };
      for (const o of obs) {
        if (o.a === o.b) { add(o.a, o.ms / 2); continue; }
        add(o.a, o.ms - t[o.b]);
        add(o.b, o.ms - t[o.a]);
      }
      for (const p of Object.keys(sum)) t[p] = 0.5 * t[p] + 0.5 * Math.max(100, sum[p] / cnt[p]);
    }
    for (const p of Object.keys(t)) { const s = get(p); s.paceMs = Math.round(t[p]); s.paceN = n[p]; }
  }
  for (const [p, xs] of Object.entries(rec)) { const s = get(p); s.recallN = xs.length; s.recallMs = Math.round(xs.reduce((a, b) => a + b, 0) / xs.length); }
  return st;
}

export const medianOf = (xs: number[]) => { if (!xs.length) return 0; const a = xs.slice().sort((p, q) => p - q); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };

/** Pairs written wrong most (at least twice), worst first. */
export function missedPairs(st: Record<string, PairStat>, min = 2): PairStat[] {
  return Object.values(st).filter((p) => p.miss >= min).sort((a, b) => b.miss - a.miss || b.miss / b.seen - a.miss / a.seen);
}

/** Pairs clearly slower to place than your usual (at least 1.4× your median, measured on 3+ stops). */
export function slowPairs(st: Record<string, PairStat>, minN = 3): PairStat[] {
  const xs = Object.values(st).filter((p) => p.paceMs !== null && p.paceN >= minN);
  if (xs.length < 8) return [];
  const med = medianOf(xs.map((p) => p.paceMs!));
  return xs.filter((p) => p.paceMs! >= med * 1.4).sort((a, b) => b.paceMs! - a.paceMs!);
}

/**
 * Advice only: after a clean run of the whole sheet at this size, offer the next size.
 * Returns the suggested row count, or null.
 */
export function nextSize(runs: SheetRun[], rows: number): number | null {
  const last = runs.filter((r) => usable(r) && !r.abandoned && r.rows === rows).pop();
  if (!last) return null;
  const clean = last.written === last.digits.length && last.right === last.written;
  const i = ROW_CHOICES.indexOf(rows);
  return clean && i >= 0 && i < ROW_CHOICES.length - 1 ? ROW_CHOICES[i + 1] : null;
}

export const digitsPerMin = (r: SheetRun) => (r.memMs > 0 ? Math.round(r.reached / (r.memMs / 60_000)) : 0);

/** Stop name for a group, wrapping round the journey. */
export const stopName = (journey: string[], g: number) => (journey.length ? journey[g % journey.length] : '');
