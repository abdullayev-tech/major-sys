/*
 * The Daily 3: three cards a day, learned deeply on top of normal practice (never instead of it).
 *
 *   pick     the app suggests the 3 cards that need it most (pictures that keep failing,
 *            mix-ups, slow cards, fading cards, then new ones); any of them can be swapped
 *   study    each card face up: the link, the letter code, the scene, and the cards it gets
 *            mixed up with side by side with the detail that tells them apart; then one story
 *            that links the three pictures (it also stores "today's number", e.g. 78 92 86)
 *   reps     4 short quizzes spread over the day: now, 10 min later, 1 h later, 3 h later
 *            (expanding gaps, the classic spacing schedule). Playing in between is allowed and
 *            logged; it just doesn't count as the next rep.
 *   deck     today's 3 + yesterday's 3 + the day before's 3 (9 cards seen again 1 and 2 days later)
 *            + the 11 cards they get mixed up with or you miss most = 20
 *
 * Pure functions here; persistence lives in store.ts.
 */
import { dayKey } from './analytics';
import { cardKnow, fluency, typicalMs } from './memory';
import { newList, partnersOf, seen, weakRank, type Ctx } from './scheduler';
import type { DailyPick, Session } from './types';
import { NUMS } from './types';

export const DAILY_N = 3;
export const DECK_SIZE = 20;
const MIN = 60_000;
/** Earliest start of each rep after the previous one ended. */
export const REP_GAPS = [0, 10 * MIN, 60 * MIN, 180 * MIN];
export const REP_LABELS = ['Now', '+10 min', '+1 h', '+3 h'];

export interface Suggestion { n: string; why: string; prio: number }

/** Day key `offset` days from `now` (negative = past). */
export function dayOf(now: number, offset = 0): string {
  const d = new Date(now);
  d.setHours(12, 0, 0, 0); // noon, so daylight-saving shifts can't skip a day
  d.setDate(d.getDate() + offset);
  return dayKey(d.getTime());
}

/** Every card ranked by how much a day of deep study would help, with the reason in words. */
export function rankForDaily(c: Ctx, exclude: Set<string> = new Set()): Suggestion[] {
  const out: Suggestion[] = [];
  const weak = new Map(weakRank(c).map((w) => [w.n, w.weakness]));
  for (const n of NUMS) {
    if (exclude.has(n) || !seen(n, c.facets)) continue;
    const kn = cardKnow(n, c.facets, c.now, c.k);
    const fs = [c.facets[`${n}:n2i`], c.facets[`${n}:i2n`]].filter((f) => f && f.reps);
    const lapses = fs.reduce((s, f) => s + f.lapses, 0);
    const misses = fs.reduce((s, f) => s + f.ng, 0);
    const mix = partnersOf(n, c).find((p) => p.from === 'mixup' && p.count >= 2);
    const slow = fs.find((f) => f.latN >= 2 && (fluency(f) ?? 1) < 0.45);
    let prio = weak.get(n) ?? 0;
    let why = `Score ${kn.score ?? 0}`;
    if (kn.r !== null && kn.r < 0.8) { prio += 5; why = `Fading: ${Math.round(kn.r * 100)}% recall`; }
    if (slow) { prio += 8; why = `Slow: about ${(typicalMs(slow) / 1000).toFixed(1)} s`; }
    if (mix) { prio += 10 + mix.count * 2; why = `Mixed up with ${mix.n} (${mix.count}×)`; }
    const sh = c.sheetPairs?.[n];
    if (sh?.slowMs) { prio += 8; why = `Slow on sheets: about ${(sh.slowMs / 1000).toFixed(1)} s`; }
    if (sh?.peeks && sh.peeks >= 2) { prio += 8 + sh.peeks * 2; why = `Peeked at on sheets ${sh.peeks}×`; }
    if (sh && sh.miss >= 2) { prio += 10 + sh.miss * 3; why = `Written wrong on sheets ${sh.miss}×`; }
    if (lapses >= 2) { prio += 12 + lapses * 2; why = `Forgotten ${lapses}× (${misses} misses)`; }
    if (kn.level === 'mastered' || (kn.score ?? 0) >= 85) prio -= 60;
    out.push({ n, why, prio });
  }
  return out.sort((a, b) => b.prio - a.prio);
}

/**
 * Today's suggestion: the three cards that need it most, never two that are each other's
 * look-alikes (the partner comes up in the study step anyway), skipping the last two days'
 * picks (they are in the deck already). Few cards seen yet? New cards fill the gap.
 */
export function suggestDaily(c: Ctx, recent: Set<string> = new Set(), rnd = Math.random): { n: string; why: string }[] {
  const picks: { n: string; why: string }[] = [];
  const blocked = new Set<string>();
  const take = (n: string, why: string) => {
    picks.push({ n, why });
    blocked.add(n);
    partnersOf(n, c).slice(0, 3).forEach((p) => blocked.add(p.n));
  };
  for (const s of rankForDaily(c, recent)) {
    if (picks.length >= DAILY_N) break;
    if (s.prio < 30 || blocked.has(s.n)) continue; // only cards that really need it
    take(s.n, s.why);
  }
  if (picks.length < DAILY_N) {
    for (const n of newList(c, DAILY_N, rnd, new Set([...blocked, ...recent]))) if (picks.length < DAILY_N && !blocked.has(n)) take(n, 'New: learn it properly from day one');
  }
  if (picks.length < DAILY_N) {
    for (const s of rankForDaily(c)) if (picks.length < DAILY_N && !blocked.has(s.n)) take(s.n, s.why);
  }
  return picks;
}

export interface Reps { done: number; at: number[]; nextAt: number; total: number }

/** Reps done today, from the finished Daily 3 rounds (a round counts once its gap has passed). */
export function dailyReps(sessions: Session[], pick: DailyPick | undefined): Reps {
  const at: number[] = [];
  if (pick) {
    const rounds = sessions
      .filter((s) => s.focus === 'daily' && s.endedAt && !s.abandoned && s.startedAt >= pick.pickedAt && dayKey(s.startedAt) === pick.day)
      .sort((a, b) => a.endedAt - b.endedAt);
    for (const s of rounds) {
      if (at.length >= REP_GAPS.length) break;
      if (!at.length || s.startedAt - at[at.length - 1] >= REP_GAPS[at.length]) at.push(s.endedAt);
    }
  }
  const done = at.length;
  const nextAt = done >= REP_GAPS.length ? 0 : done ? at[done - 1] + REP_GAPS[done] : pick?.pickedAt || 0;
  return { done, at, nextAt, total: REP_GAPS.length };
}

/** Today's 3 + the two days before: the core of the daily deck (newest first, no repeats). */
export function deckCore(daily: Record<string, DailyPick>, now: number): string[] {
  const out: string[] = [];
  for (const off of [0, -1, -2]) for (const n of daily[dayOf(now, off)]?.cards || []) if (!out.includes(n)) out.push(n);
  return out;
}

/** Cards picked in the last `days` days before today. */
export function recentPicks(daily: Record<string, DailyPick>, now: number, days = 2): Set<string> {
  const out = new Set<string>();
  for (let off = 1; off <= days; off++) for (const n of daily[dayOf(now, -off)]?.cards || []) out.add(n);
  return out;
}

/** "Today's number": the three pairs in order, e.g. 78 92 86 → "789286". */
export const todaysNumber = (pick: DailyPick) => pick.cards.join('');
