/*
 * Decides which cards go into a round.
 *
 * smart      due cards (lowest recall first) → untested direction of known cards → new cards
 * weak       your N weakest known cards (mastered ones are never used as filler)
 * new        the next N unseen cards, ignoring the daily cap
 * range      every card in a number range (e.g. a placement run over 00–79)
 * confusions pairs you mix up, back to back, so you learn the difference
 * list       specific cards (from an insight, or hand-picked)
 *
 * Cards you mix up are slotted next to each other (interleaving trains discrimination).
 */
import { cardKnow, facetScore, recallNow } from './memory';
import type { Dir, DirSetting, Facet, Focus, Settings } from './types';
import { DAY, NUMS } from './types';

export interface QItem { n: string; dir: Dir; isNew: boolean; repeat: number; why: string }

export interface Ctx {
  facets: Record<string, Facet>;
  settings: Settings;
  k: number;
  now: number;
  newToday: number; // cards seen for the first time today
}

const dirsOf = (d: DirSetting): Dir[] => (d === 'mix' ? ['n2i', 'i2n'] : [d]);
export const seen = (n: string, f: Record<string, Facet>) => !!(f[`${n}:n2i`]?.reps || f[`${n}:i2n`]?.reps);
const known = (f: Facet | undefined) => !!(f && f.reps > 0);

export function shuffle<T>(a: T[], rnd = Math.random): T[] {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** Facets whose recall probability has fallen to the target. Sorted most-forgotten first. */
export function dueList(c: Ctx, dir: DirSetting, at = c.now): { n: string; dir: Dir; r: number }[] {
  const out: { n: string; dir: Dir; r: number }[] = [];
  for (const n of NUMS) {
    let best: { n: string; dir: Dir; r: number } | null = null;
    for (const d of dirsOf(dir)) {
      const f = c.facets[`${n}:${d}`];
      if (!known(f) || f.due > at) continue;
      const r = recallNow(f, at, c.k) ?? 0;
      if (!best || r < best.r) best = { n, dir: d, r };
    }
    if (best) out.push(best);
  }
  return out.sort((a, b) => a.r - b.r);
}

/**
 * Directions never tested on cards already known the other way.
 * Waits 4 h after the other direction's last review: testing it minutes later
 * only measures short-term memory and would give the model a false first reading.
 */
export function untestedList(c: Ctx, dir: DirSetting): { n: string; dir: Dir }[] {
  const out: { n: string; dir: Dir }[] = [];
  for (const n of NUMS) {
    for (const d of dirsOf(dir)) {
      const other: Dir = d === 'n2i' ? 'i2n' : 'n2i';
      const o = c.facets[`${n}:${other}`];
      if (!known(c.facets[`${n}:${d}`]) && known(o) && o.s >= 1 && c.now - o.last >= 4 * 3600_000) out.push({ n, dir: d });
    }
  }
  return out;
}

export function newList(c: Ctx, count: number, rnd = Math.random): string[] {
  const { rangeFrom, rangeTo, newOrder } = c.settings;
  const pool = NUMS.filter((n) => +n >= rangeFrom && +n <= rangeTo && !seen(n, c.facets));
  const order = newOrder === 'random' ? shuffle(pool.slice(), rnd) : pool;
  return order.slice(0, Math.max(0, count));
}

export function newLeftToday(c: Ctx): number {
  return Math.max(0, c.settings.newPerDay - c.newToday);
}

/** For a card in a mixed round: the direction that needs work. */
export function pickDir(n: string, c: Ctx, setting: DirSetting): Dir {
  if (setting !== 'mix') return setting;
  const a = c.facets[`${n}:n2i`];
  const b = c.facets[`${n}:i2n`];
  if (!known(a)) return 'n2i';
  if (!known(b)) return a.s >= 1 ? 'i2n' : 'n2i';
  return (facetScore(a, c.now, c.k) ?? 0) <= (facetScore(b, c.now, c.k) ?? 0) ? 'n2i' : 'i2n';
}

/** Weakness ranking of known cards: low score first, leeches and lapses pushed up. */
export function weakRank(c: Ctx): { n: string; score: number; weakness: number }[] {
  const out: { n: string; score: number; weakness: number }[] = [];
  for (const n of NUMS) {
    if (!seen(n, c.facets)) continue;
    const kn = cardKnow(n, c.facets, c.now, c.k);
    const lapses = (c.facets[`${n}:n2i`]?.lapses || 0) + (c.facets[`${n}:i2n`]?.lapses || 0);
    const w = 100 - (kn.score ?? 0) + Math.min(lapses, 6) * 2 + (kn.r !== null && kn.r < 0.8 ? 5 : 0);
    out.push({ n, score: kn.score ?? 0, weakness: Math.round(w * 10) / 10 });
  }
  return out.sort((a, b) => b.weakness - a.weakness);
}

export interface Pair { a: string; b: string; count: number }

/** Pairs the user actually confused (Picture → Number answers). */
export function confusionPairs(facets: Record<string, Facet>): Pair[] {
  const m = new Map<string, number>();
  for (const f of Object.values(facets)) {
    for (const [x, cnt] of Object.entries(f.conf || {})) {
      if (x === f.n) continue;
      const key = [f.n, x].sort().join('|');
      m.set(key, (m.get(key) || 0) + cnt);
    }
  }
  return [...m.entries()].map(([k, count]) => { const [a, b] = k.split('|'); return { a, b, count }; })
    .sort((p, q) => q.count - p.count);
}

/** Put each card's strongest confusion partner right after it (≤ 20 % extra). */
function addContrast(items: QItem[], c: Ctx, pairs: Pair[], size: number): QItem[] {
  const strong = pairs.filter((p) => p.count >= 2);
  if (!strong.length) return items;
  const inRound = new Set(items.map((i) => i.n));
  const budget = Math.max(1, Math.floor(size * 0.2));
  let added = 0;
  const out: QItem[] = [];
  for (const it of items) {
    out.push(it);
    if (added >= budget) continue;
    const p = strong.find((q) => q.a === it.n || q.b === it.n);
    if (!p) continue;
    const other = p.a === it.n ? p.b : p.a;
    if (inRound.has(other) || !seen(other, c.facets)) continue;
    inRound.add(other);
    out.push({ n: other, dir: it.dir, isNew: false, repeat: 0, why: `mixed up with ${it.n}` });
    added++;
  }
  return out;
}

/** Spread b evenly through a. */
function spread<T>(a: T[], b: T[]): T[] {
  if (!b.length) return a.slice();
  if (!a.length) return b.slice();
  const out: T[] = [];
  const total = a.length + b.length;
  let ai = 0;
  let bi = 0;
  for (let i = 0; i < total; i++) {
    const ideal = Math.floor(((bi + 0.5) * total) / b.length);
    if (bi < b.length && (i >= ideal || ai >= a.length)) out.push(b[bi++]);
    else out.push(a[ai++]);
  }
  return out;
}

export interface RoundOpts { focus: Focus; size: number; from?: number; to?: number; cards?: string[]; rnd?: () => number }

export function buildRound(c: Ctx, o: RoundOpts): QItem[] {
  const rnd = o.rnd || Math.random;
  const dir = c.settings.dir;
  const size = Math.max(1, o.size);
  const pairs = confusionPairs(c.facets);
  switch (o.focus) {
    case 'smart': {
      const due = dueList(c, dir).slice(0, size)
        .map<QItem>((d) => ({ n: d.n, dir: d.dir, isNew: false, repeat: 0, why: `${Math.round(d.r * 100)}% recall` }));
      const taken = new Set(due.map((d) => d.n));
      const unt = untestedList(c, dir).filter((u) => !taken.has(u.n));
      const fill: QItem[] = [];
      for (const u of shuffle(unt, rnd)) {
        if (due.length + fill.length >= size) break;
        if (taken.has(u.n)) continue;
        taken.add(u.n);
        fill.push({ n: u.n, dir: u.dir, isNew: false, repeat: 0, why: 'first time this way' });
      }
      const room = size - due.length - fill.length;
      const fresh = newList(c, Math.min(room, newLeftToday(c)), rnd)
        .map<QItem>((n) => ({ n, dir: dir === 'i2n' ? 'i2n' : 'n2i', isNew: true, repeat: 0, why: 'new' }));
      const old = addContrast(shuffle([...due, ...fill], rnd), c, pairs, size);
      return spread(old, fresh);
    }
    case 'weak': {
      const list = weakRank(c).filter((w) => w.score < 85).slice(0, size);
      const items = list.map<QItem>((w) => ({ n: w.n, dir: pickDir(w.n, c, dir), isNew: false, repeat: 0, why: `score ${w.score}` }));
      return addContrast(shuffle(items, rnd), c, pairs, size);
    }
    case 'new':
      return newList(c, size, rnd).map((n) => ({ n, dir: dir === 'i2n' ? 'i2n' : 'n2i', isNew: true, repeat: 0, why: 'new' }));
    case 'range': {
      const from = Math.min(o.from ?? 0, o.to ?? 99);
      const to = Math.max(o.from ?? 0, o.to ?? 99);
      const ns = NUMS.filter((n) => +n >= from && +n <= to);
      return shuffle(ns.map((n) => ({ n, dir: pickDir(n, c, dir), isNew: !seen(n, c.facets), repeat: 0, why: 'range' })), rnd);
    }
    case 'confusions': {
      const out: QItem[] = [];
      const used = new Set<string>();
      for (const p of pairs) {
        if (out.length >= size) break;
        for (const n of [p.a, p.b]) {
          if (used.has(n) || !seen(n, c.facets)) continue;
          used.add(n);
          out.push({ n, dir: 'i2n', isNew: false, repeat: 0, why: `pair ${p.a}↔${p.b}` });
        }
      }
      return out;
    }
    case 'list':
      return shuffle((o.cards || []).filter((n) => NUMS.includes(n)).slice(0, size)
        .map((n) => ({ n, dir: pickDir(n, c, dir), isNew: !seen(n, c.facets), repeat: 0, why: 'picked' })), rnd);
    default:
      return [];
  }
}

/** After a miss: bring the card back a few cards later (max twice per round). */
export function requeue(queue: QItem[], idx: number, item: QItem, missed: boolean): QItem[] {
  if (!missed || item.repeat >= 2) return queue;
  const q = queue.slice();
  const at = Math.min(q.length, idx + 1 + (item.repeat === 0 ? 3 : 5));
  q.splice(at, 0, { ...item, repeat: item.repeat + 1, isNew: false, why: 'try again' });
  return q;
}

/** How many cards will be due by `at` (for reminders and the forecast). */
export function dueCountAt(c: Ctx, at: number, dir: DirSetting = 'mix'): number {
  return dueList(c, dir, at).length;
}

export function forecast(c: Ctx, days: number): number[] {
  const out: number[] = [];
  const start = new Date(c.now);
  start.setHours(0, 0, 0, 0);
  let prev = 0;
  for (let i = 0; i < days; i++) {
    const total = dueCountAt(c, start.getTime() + (i + 1) * DAY - 1);
    out.push(Math.max(0, total - prev));
    prev = total;
  }
  return out;
}
