/*
 * Decides which cards go into a round. Nothing here ever blocks practice:
 * when nothing is due, the next-best cards are served instead.
 *
 * smart      due cards (lowest recall first) → other direction of known cards →
 *            new cards (share of the free room set in Settings) → extra practice
 *            (weakest known cards first, ones answered in the last 15 min last)
 * weak       your N weakest known cards
 * known      known cards in random order (sprints)
 * new        the next N unseen cards
 * range      every card in a number range (e.g. a placement run over 00–79)
 * confusions pairs you mix up, back to back, so you learn the difference
 * list       specific cards (from an insight, or hand-picked)
 * daily      a Daily 3 rep: the three cards both ways, each followed by a card it gets mixed up with
 * dailydeck  today's 3 + the last two days' 3, then the cards they get mixed up with, then the most missed
 *
 * Cards you mix up are slotted next to each other (interleaving trains discrimination).
 * A smart round takes at most 2 cards that keep failing, so they can't sink a whole round
 * (Daily 3, Weakest and Mix-ups still serve them; nothing is ever locked).
 */
import { cardKnow, facetScore, recallNow } from './memory';
import type { Card, Dir, DirSetting, Facet, Focus, Settings } from './types';
import { DAY, DIRS, NUMS } from './types';

export interface QItem {
  n: string; dir: Dir; isNew: boolean; repeat: number; why: string;
  study?: boolean; // shown face up to look at again, not asked (after a second miss)
}

export interface Ctx {
  facets: Record<string, Facet>;
  settings: Settings;
  k: number;
  now: number;
  newToday: number; // cards seen for the first time today (for coach tips, never a cap)
  cards?: Record<string, Card>; // card content, for "watch out" partners (optional so tests can leave it out)
  resets?: Record<string, number>; // n → when its memory was reset (a new picture)
  sheetPairs?: Record<string, { miss: number; slowMs: number | null; peeks?: number }>; // what recent Speed Numbers sheets say about each pair
}

/** A new picture (memory reset) not met yet: smart rounds bring up to this many in ahead of the backlog. */
export const REPIC_PER_ROUND = 2;
const newPicturesWaiting = (c: Ctx, taken: Set<string>) =>
  NUMS.filter((n) => c.resets?.[n] && !seen(n, c.facets) && !taken.has(n)).sort((a, b) => c.resets![a] - c.resets![b]);

const dirsOf = (d: DirSetting): Dir[] => (d === 'mix' ? ['n2i', 'i2n'] : [d]);
export const seen = (n: string, f: Record<string, Facet>) => !!(f[`${n}:n2i`]?.reps || f[`${n}:i2n`]?.reps);
const known = (f: Facet | undefined) => !!(f && f.reps > 0);
const RECENT_MS = 15 * 60_000;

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

/** Directions never tested on cards already known the other way. */
export function untestedList(c: Ctx, dir: DirSetting): { n: string; dir: Dir }[] {
  const out: { n: string; dir: Dir }[] = [];
  for (const n of NUMS) {
    for (const d of dirsOf(dir)) {
      const other: Dir = d === 'n2i' ? 'i2n' : 'n2i';
      if (!known(c.facets[`${n}:${d}`]) && known(c.facets[`${n}:${other}`])) out.push({ n, dir: d });
    }
  }
  return out;
}

export function newList(c: Ctx, count: number, rnd = Math.random, exclude: Set<string> = new Set()): string[] {
  const { rangeFrom, rangeTo, newOrder } = c.settings;
  const inRange = (n: string) => +n >= Math.min(rangeFrom, rangeTo) && +n <= Math.max(rangeFrom, rangeTo);
  let pool = NUMS.filter((n) => inRange(n) && !seen(n, c.facets) && !exclude.has(n));
  // range used up? keep going with the rest of 00–99 instead of stopping
  if (pool.length < count) pool = pool.concat(NUMS.filter((n) => !inRange(n) && !seen(n, c.facets) && !exclude.has(n)));
  const order = newOrder === 'random' ? shuffle(pool.slice(), rnd) : pool;
  return order.slice(0, Math.max(0, count));
}

export const unseenCount = (c: Ctx) => NUMS.filter((n) => !seen(n, c.facets)).length;

/** For a card in a mixed round: the direction that needs work. */
export function pickDir(n: string, c: Ctx, setting: DirSetting): Dir {
  if (setting !== 'mix') return setting;
  const a = c.facets[`${n}:n2i`];
  const b = c.facets[`${n}:i2n`];
  if (!known(a)) return 'n2i';
  if (!known(b)) return 'i2n';
  return (facetScore(a, c.now, c.k) ?? 0) <= (facetScore(b, c.now, c.k) ?? 0) ? 'n2i' : 'i2n';
}

const lastSeen = (n: string, c: Ctx) => Math.max(c.facets[`${n}:n2i`]?.last || 0, c.facets[`${n}:i2n`]?.last || 0);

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

export const HARD_PER_ROUND = 2;

/** A card that keeps failing: forgotten 3+ times after it was learned, or missed in 40 %+ of 5+ answers. */
export function hardCard(n: string, facets: Record<string, Facet>): boolean {
  let lapses = 0, ng = 0, reps = 0;
  for (const d of DIRS) { const f = facets[`${n}:${d}`]; if (f?.reps) { lapses += f.lapses; ng += f.ng; reps += f.reps; } }
  return lapses >= 3 || (ng >= 5 && ng / reps >= 0.4);
}

/** Known cards for extra practice: weakest first, anything answered in the last 15 min goes last. */
export function practiceList(c: Ctx, exclude: Set<string>): { n: string; score: number }[] {
  return weakRank(c)
    .filter((w) => !exclude.has(w.n))
    .map((w) => ({ n: w.n, score: w.score, key: w.weakness - (c.now - lastSeen(w.n, c) < RECENT_MS ? 1000 : 0) }))
    .sort((a, b) => b.key - a.key)
    .map(({ n, score }) => ({ n, score }));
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

export interface Partner { n: string; count: number; from: 'mixup' | 'watch' }

const numsIn = (text: string | undefined): string[] => (text || '').match(/\b\d{2}\b/g) || [];

/**
 * Cards this one gets confused with: real mix-ups first (most often first, both ways round),
 * then the numbers its "watch out" note warns about (and cards whose note warns about it).
 */
export function partnersOf(n: string, c: Pick<Ctx, 'facets' | 'cards'>): Partner[] {
  const m = new Map<string, number>();
  for (const d of DIRS) for (const [x, k] of Object.entries(c.facets[`${n}:${d}`]?.conf || {})) if (x !== n) m.set(x, (m.get(x) || 0) + k);
  for (const f of Object.values(c.facets)) if (f.n !== n && f.conf?.[n]) m.set(f.n, (m.get(f.n) || 0) + f.conf[n]);
  const out: Partner[] = [...m.entries()].sort((a, b) => b[1] - a[1]).map(([x, count]) => ({ n: x, count, from: 'mixup' }));
  const has = new Set([n, ...out.map((p) => p.n)]);
  const warned = numsIn(c.cards?.[n]?.watch).concat(NUMS.filter((x) => x !== n && numsIn(c.cards?.[x]?.watch).includes(n)));
  for (const x of warned) if (NUMS.includes(x) && !has.has(x)) { has.add(x); out.push({ n: x, count: 0, from: 'watch' }); }
  return out;
}

/** Put each card's strongest confusion partner right after it (≤ 20 % extra). */
function addContrast(items: QItem[], c: Ctx, pairs: Pair[], size: number, exclude: Set<string>): QItem[] {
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
    if (inRound.has(other) || exclude.has(other) || !seen(other, c.facets)) continue;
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

export interface RoundOpts { focus: Focus; size: number; from?: number; to?: number; cards?: string[]; exclude?: string[]; rnd?: () => number }

/** What a smart round would contain, by kind (for the home screen). */
export interface SmartPlan { due: QItem[]; other: QItem[]; fresh: QItem[]; extra: QItem[]; held: string[] }

export function smartPlan(c: Ctx, size: number, rnd = Math.random, exclude: Set<string> = new Set()): SmartPlan {
  const dir = c.settings.dir;
  const taken = new Set(exclude);
  // cards that keep failing: only HARD_PER_ROUND of them per round (the most forgotten first)
  let hard = 0;
  const held: string[] = [];
  const fits = (n: string) => {
    if (!hardCard(n, c.facets)) return true;
    if (hard < HARD_PER_ROUND) { hard++; return true; }
    if (!held.includes(n)) held.push(n);
    return false;
  };
  // a card whose picture changed is waiting to be learned again: don't let the backlog hide it for days
  const repic = newPicturesWaiting(c, taken).slice(0, Math.min(REPIC_PER_ROUND, Math.max(0, size - 1)));
  repic.forEach((n) => taken.add(n));
  const cap = size - repic.length;
  const due: QItem[] = [];
  for (const d of dueList(c, dir)) {
    if (due.length >= cap) break;
    if (taken.has(d.n) || !fits(d.n)) continue;
    taken.add(d.n);
    due.push({ n: d.n, dir: d.dir, isNew: false, repeat: 0, why: `${Math.round(d.r * 100)}% recall` });
  }
  const other: QItem[] = [];
  for (const u of shuffle(untestedList(c, dir), rnd)) {
    if (due.length + other.length >= cap) break;
    if (taken.has(u.n) || !fits(u.n)) continue;
    taken.add(u.n);
    other.push({ n: u.n, dir: u.dir, isNew: false, repeat: 0, why: 'first time this way' });
  }
  const room = size - due.length - other.length;
  const share = Math.min(1, Math.max(0, c.settings.newShare));
  const rest = room - repic.length;
  const fresh = repic.concat(newList(c, rest > 0 ? Math.ceil(rest * share) : 0, rnd, taken))
    .map<QItem>((n, i) => ({ n, dir: dir === 'i2n' ? 'i2n' : 'n2i', isNew: true, repeat: 0, why: i < repic.length ? 'new picture' : 'new' }));
  fresh.forEach((q) => taken.add(q.n));
  let extra: QItem[] = [];
  for (const w of practiceList(c, taken)) {
    if (extra.length >= room - fresh.length) break;
    if (!fits(w.n)) continue;
    extra.push({ n: w.n, dir: pickDir(w.n, c, dir), isNew: false, repeat: 0, why: 'extra practice' });
  }
  // no known cards left to practise: fill with more new ones rather than a short round
  if (fresh.length + extra.length < room) {
    extra.forEach((q) => taken.add(q.n));
    const more = newList(c, room - fresh.length - extra.length, rnd, taken)
      .map<QItem>((n) => ({ n, dir: dir === 'i2n' ? 'i2n' : 'n2i', isNew: true, repeat: 0, why: 'new' }));
    extra = extra.concat(more);
  }
  // still short (almost every card keeps failing): the held-back ones fill it rather than a short round
  while (fresh.length + extra.length < room && held.length) {
    const n = held.shift()!;
    extra.push({ n, dir: pickDir(n, c, dir), isNew: false, repeat: 0, why: 'extra practice' });
  }
  return { due, other, fresh, extra, held };
}

export function buildRound(c: Ctx, o: RoundOpts): QItem[] {
  const rnd = o.rnd || Math.random;
  const dir = c.settings.dir;
  const size = Math.max(1, o.size);
  const ex = new Set(o.exclude || []);
  const pairs = confusionPairs(c.facets);
  switch (o.focus) {
    case 'smart': {
      const p = smartPlan(c, size, rnd, ex);
      const head = addContrast(shuffle([...p.due, ...p.other], rnd), c, pairs, size, ex);
      return spread([...head, ...p.extra], p.fresh);
    }
    case 'weak': {
      const items = weakRank(c).filter((w) => !ex.has(w.n)).slice(0, size)
        .map<QItem>((w) => ({ n: w.n, dir: pickDir(w.n, c, dir), isNew: false, repeat: 0, why: `score ${w.score}` }));
      return addContrast(shuffle(items, rnd), c, pairs, size, ex);
    }
    case 'known': {
      const ns = shuffle(NUMS.filter((n) => seen(n, c.facets) && !ex.has(n)), rnd).slice(0, size);
      return ns.map((n) => ({ n, dir: pickDir(n, c, dir), isNew: false, repeat: 0, why: '' }));
    }
    case 'new':
      return newList(c, size, rnd, ex).map((n) => ({ n, dir: dir === 'i2n' ? 'i2n' : 'n2i', isNew: true, repeat: 0, why: 'new' }));
    case 'range': {
      const from = Math.min(o.from ?? 0, o.to ?? 99);
      const to = Math.max(o.from ?? 0, o.to ?? 99);
      const ns = NUMS.filter((n) => +n >= from && +n <= to && !ex.has(n));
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
    case 'daily':
      return dailyRep(c, o.cards || [], rnd);
    case 'dailydeck':
      return dailyDeck(c, o.cards || [], size, rnd);
    default:
      return [];
  }
}

export const DAILY_TAG = 'Daily 3';
export const CONTRAST_TAG = 'Tell them apart';
const uniqNums = (ns: string[]) => [...new Set(ns)].filter((n) => NUMS.includes(n));

/**
 * One Daily 3 rep. Number → picture for all three first, then picture → number,
 * each followed by the card it is most often mixed up with (so the difference is trained).
 * Ignores the direction setting: both directions are the point.
 */
export function dailyRep(c: Ctx, cards: string[], rnd = Math.random): QItem[] {
  const core = uniqNums(cards);
  const taken = new Set(core);
  const first = shuffle(core.map<QItem>((n) => ({ n, dir: 'n2i', isNew: false, repeat: 0, why: DAILY_TAG })), rnd);
  const second: QItem[] = [];
  for (const n of shuffle(core.slice(), rnd)) {
    second.push({ n, dir: 'i2n', isNew: false, repeat: 0, why: DAILY_TAG });
    const p = partnersOf(n, c).find((x) => !taken.has(x.n) && seen(x.n, c.facets));
    if (p) { taken.add(p.n); second.push({ n: p.n, dir: 'i2n', isNew: false, repeat: 0, why: CONTRAST_TAG }); }
  }
  return [...first, ...second];
}

/**
 * The daily deck: the Daily 3 of today, yesterday and the day before (the core), then the cards
 * the core gets mixed up with (round robin, each placed right after its card), then the most
 * missed cards overall, up to `size`.
 */
export function dailyDeck(c: Ctx, coreIn: string[], size: number, rnd = Math.random): QItem[] {
  const core = uniqNums(coreIn).slice(0, size);
  if (!core.length) return [];
  const taken = new Set(core);
  const groups: QItem[][] = core.map((n) => [{ n, dir: pickDir(n, c, 'mix'), isNew: !seen(n, c.facets), repeat: 0, why: DAILY_TAG }]);
  const lists = core.map((n) => partnersOf(n, c).filter((p) => seen(p.n, c.facets)).map((p) => p.n));
  const room = size - core.length;
  let added = 0;
  while (added < room && lists.some((l) => l.length)) {
    for (let i = 0; i < core.length && added < room; i++) {
      let x = lists[i].shift();
      while (x && taken.has(x)) x = lists[i].shift();
      if (!x) continue;
      taken.add(x);
      groups[i].push({ n: x, dir: 'i2n', isNew: false, repeat: 0, why: CONTRAST_TAG });
      added++;
    }
  }
  const rest = practiceList(c, taken).slice(0, room - added)
    .map<QItem[]>((w) => [{ n: w.n, dir: pickDir(w.n, c, 'mix'), isNew: false, repeat: 0, why: 'often missed' }]);
  return spread(shuffle(groups, rnd), rest).flat(); // a card and its look-alike stay back to back
}

/**
 * After a miss: the card comes back 3 cards later, again and again until you get it.
 * Missed again? Asking blind once more rarely works (the owner's log: 28 % right on the 2nd
 * retry, about 20 % after that), so it is first shown face up to look at, then asked 3 cards later.
 */
export function requeue(queue: QItem[], idx: number, item: QItem, missed: boolean): QItem[] {
  if (!missed || item.study) return queue;
  const q = queue.slice();
  const again: QItem = { ...item, repeat: item.repeat + 1, isNew: false, why: 'try again', study: false };
  if (item.repeat === 0) {
    q.splice(Math.min(q.length, idx + 4), 0, again);
    return q;
  }
  const look = Math.min(q.length, idx + 2);
  q.splice(look, 0, { ...item, isNew: false, why: 'look again', study: true });
  q.splice(Math.min(q.length, look + 4), 0, again);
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
