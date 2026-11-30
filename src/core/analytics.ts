/*
 * Reads the review log and memory states and explains them in plain words:
 * per-card diagnoses (why this card is weak) and global patterns
 * (time of day, fatigue, digits, picture types, speed, self-rating honesty).
 */
import { cardKnow, facetScore, fluency, recallNow, typicalMs, type CardKnow } from './memory';
import { confusionPairs, seen } from './scheduler';
import type { Card, Drill, Facet, Review, Session } from './types';
import { DAY, NUMS } from './types';

export type Tone = 'good' | 'warn' | 'bad' | 'info';

export interface Diag { code: string; tone: Tone; text: string }

export interface Insight {
  id: string;
  tone: Tone;
  title: string;
  body: string;
  cards?: string[];
  action?: 'weak' | 'confusions' | 'list-insta' | 'list' | 'reminder';
  hour?: number;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const sec = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
export function median(xs: number[]): number {
  if (!xs.length) return 0;
  const a = xs.slice().sort((p, q) => p - q);
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}
const dirName = (d: string) => (d === 'n2i' ? 'Number → Picture' : 'Picture → Number');

export function cardDiagnoses(n: string, card: Card | undefined, facets: Record<string, Facet>, now: number, k: number): Diag[] {
  const out: Diag[] = [];
  const a = facets[`${n}:n2i`];
  const b = facets[`${n}:i2n`];
  const fs = [a, b].filter((f): f is Facet => !!f && f.reps > 0);
  if (!fs.length) return [{ code: 'new', tone: 'info', text: 'Not studied yet.' }];
  const kn = cardKnow(n, facets, now, k);
  const lapses = fs.reduce((s, f) => s + f.lapses, 0);
  const ok = fs.reduce((s, f) => s + f.ok, 0);
  const all = fs.reduce((s, f) => s + f.reps, 0);

  if (lapses >= 4 && (all - ok) / all > 0.3) {
    out.push({ code: 'leech', tone: 'bad', text: `Forgotten ${lapses} times after learning it. This picture isn't sticking: ${card?.backup ? `try the backup (${card.backup}) or ` : ''}make the scene stranger and more physical.` });
  }
  const partners = new Map<string, number>();
  for (const f of fs) for (const [x, c] of Object.entries(f.conf || {})) partners.set(x, (partners.get(x) || 0) + c);
  for (const f of Object.values(facets)) if (f.n !== n && f.conf?.[n]) partners.set(f.n, (partners.get(f.n) || 0) + f.conf[n]);
  const top = [...partners.entries()].sort((p, q) => q[1] - p[1])[0];
  if (top && top[1] >= 2) out.push({ code: 'confused', tone: 'warn', text: `Mixed up with ${top[0]} ${top[1]} times. Make one detail of each picture impossible to share.` });

  for (const f of fs) {
    const fl = fluency(f);
    if (fl !== null && f.latN >= 3 && fl < 0.4 && f.ok / f.reps >= 0.75) {
      out.push({ code: 'slow', tone: 'warn', text: `${dirName(f.dir)}: you know it, but slowly (about ${sec(typicalMs(f))}). Insta rounds turn this into a reflex.` });
    }
  }
  if (kn.n2i !== null && kn.i2n !== null && Math.abs(kn.n2i - kn.i2n) >= 25) {
    const strong = kn.n2i > kn.i2n ? 'n2i' : 'i2n';
    out.push({ code: 'oneway', tone: 'warn', text: `One-way: ${dirName(strong)} is strong (${Math.max(kn.n2i, kn.i2n)}), the other way is weak (${Math.min(kn.n2i, kn.i2n)}).` });
  } else if (fs.length === 1) {
    out.push({ code: 'untested', tone: 'info', text: `Not tested ${dirName(fs[0].dir === 'n2i' ? 'i2n' : 'n2i')} yet.` });
  }
  const easyN = fs.reduce((s, f) => s + f.easyN, 0);
  const easyMiss = fs.reduce((s, f) => s + f.easyMiss, 0);
  if (easyN >= 2 && easyMiss / easyN >= 0.5) out.push({ code: 'overconfident', tone: 'warn', text: `After you pressed Easy, you missed it the next time ${easyMiss} of ${easyN} times. Be stricter with this one.` });
  if (kn.r !== null && kn.r < 0.8) out.push({ code: 'fading', tone: 'info', text: `Fading: about ${pct(kn.r)} chance you'd recall it right now.` });
  const fl = Math.min(...fs.map((f) => fluency(f) ?? 0));
  if (kn.level === 'mastered' && fl >= 0.7) out.push({ code: 'automatic', tone: 'good', text: `Automatic: fast, and stable for about ${Math.round(kn.minS)} days.` });
  return out;
}

export interface Overview {
  seen: number;
  levels: Record<string, number>;
  expectedNow: number;   // expected number of seen cards you'd recall now
  reviews: number;
  accuracy14: number | null;
  medianMs14: number | null;
  minutes: number;
  streak: number;
  bestStreak: number;
  daysActive14: number;
  perDay14: number[];
}

export function dayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function streaks(reviews: Review[], now: number): { streak: number; best: number } {
  const days = new Set(reviews.map((r) => dayKey(r.ts)));
  let streak = 0;
  const d = new Date(now);
  if (!days.has(dayKey(d.getTime()))) d.setDate(d.getDate() - 1);
  while (days.has(dayKey(d.getTime()))) { streak++; d.setDate(d.getDate() - 1); }
  const sorted = [...days].sort();
  let best = 0;
  let run = 0;
  let prev = 0;
  for (const k of sorted) {
    const t = new Date(k + 'T12:00:00').getTime();
    run = prev && Math.round((t - prev) / DAY) === 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = t;
  }
  return { streak, best };
}

export function overview(facets: Record<string, Facet>, reviews: Review[], now: number, k: number): Overview {
  const levels: Record<string, number> = { new: 0, shaky: 0, learning: 0, solid: 0, mastered: 0 };
  let seenN = 0;
  let expected = 0;
  for (const n of NUMS) {
    const kn = cardKnow(n, facets, now, k);
    levels[kn.level]++;
    if (kn.level !== 'new') {
      seenN++;
      const rs = [recallNow(facets[`${n}:n2i`], now, k), recallNow(facets[`${n}:i2n`], now, k)].filter((x): x is number => x !== null);
      expected += rs.reduce((s, x) => s + x, 0) / rs.length;
    }
  }
  const since = now - 14 * DAY;
  const recent = reviews.filter((r) => r.ts >= since && r.repeat === 0);
  const acc = recent.length ? recent.filter((r) => r.rating >= 2).length / recent.length : null;
  const ms = recent.filter((r) => r.rating >= 2 && r.input === 'flip').map((r) => r.recallMs);
  const minutes = reviews.reduce((s, r) => s + Math.min(60_000, r.ratedAt - r.shownAt), 0) / 60_000;
  const { streak, best } = streaks(reviews, now);
  const perDay14: number[] = [];
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  for (let i = 13; i >= 0; i--) {
    const a = today.getTime() - i * DAY;
    perDay14.push(reviews.filter((r) => r.ts >= a && r.ts < a + DAY).length);
  }
  return {
    seen: seenN, levels, expectedNow: Math.round(expected), reviews: reviews.length,
    accuracy14: acc, medianMs14: ms.length ? median(ms) : null, minutes: Math.round(minutes),
    streak, bestStreak: best, daysActive14: perDay14.filter((x) => x > 0).length, perDay14,
  };
}

const BUCKETS: { name: string; from: number; to: number; hour: number }[] = [
  { name: 'in the morning', from: 5, to: 11, hour: 8 },
  { name: 'in the afternoon', from: 11, to: 17, hour: 14 },
  { name: 'in the evening', from: 17, to: 22, hour: 20 },
  { name: 'late at night', from: 22, to: 29, hour: 22 },
];
const bucketOf = (h: number) => BUCKETS.find((b) => (h >= b.from && h < b.to) || (h + 24 >= b.from && h + 24 < b.to))!;

export function timeOfDay(reviews: Review[]): { name: string; hour: number; n: number; acc: number; ms: number }[] {
  return BUCKETS.map((b) => {
    const rs = reviews.filter((r) => r.repeat === 0 && bucketOf(r.hour) === b);
    const ok = rs.filter((r) => r.rating >= 2);
    return { name: b.name, hour: b.hour, n: rs.length, acc: rs.length ? ok.length / rs.length : 0, ms: median(ok.map((r) => r.recallMs)) };
  });
}

/** Most common study hour (for suggesting a reminder time). */
export function usualHour(reviews: Review[]): number | null {
  if (reviews.length < 30) return null;
  const sessions = new Map<string, number>();
  for (const r of reviews) if (!sessions.has(r.session)) sessions.set(r.session, r.hour);
  const counts = new Array(24).fill(0);
  for (const h of sessions.values()) counts[h]++;
  const max = Math.max(...counts);
  return max ? counts.indexOf(max) : null;
}

export function insights(
  cards: Record<string, Card>, facets: Record<string, Facet>, reviews: Review[], sessions: Session[],
  now: number, k: number, kN: number, letters: string[], instaMs: number, drills: Drill[] = [],
): Insight[] {
  const out: Insight[] = [];
  const first = reviews.filter((r) => r.repeat === 0);
  const seenNs = NUMS.filter((n) => seen(n, facets));
  const know: Record<string, CardKnow> = {};
  for (const n of seenNs) know[n] = cardKnow(n, facets, now, k);
  const avg = (ns: string[]) => ns.length ? ns.reduce((s, n) => s + (know[n].score ?? 0), 0) / ns.length : 0;

  if (!seenNs.length) {
    out.push({ id: 'start', tone: 'info', title: 'Nothing to analyse yet', body: 'Play a few rounds. After about 50 answers this page starts finding your patterns.' });
    return out;
  }

  // Leeches
  const leeches = seenNs.filter((n) => cardDiagnoses(n, cards[n], facets, now, k).some((d) => d.code === 'leech'));
  if (leeches.length) out.push({ id: 'leech', tone: 'bad', title: `${leeches.length} picture${leeches.length > 1 ? 's keep' : ' keeps'} failing`, body: `${leeches.join(', ')}: forgotten again and again. More reviews won't fix a weak picture. Open the card and change or sharpen the image.`, cards: leeches, action: 'list' });

  // Confusions
  const pairs = confusionPairs(facets).filter((p) => p.count >= 2).slice(0, 3);
  if (pairs.length) out.push({ id: 'pairs', tone: 'warn', title: 'Numbers you mix up', body: pairs.map((p) => `${p.a} ↔ ${p.b} (${p.count}×)`).join(' · ') + '. A confusion round puts them back to back so you learn the difference.', cards: pairs.flatMap((p) => [p.a, p.b]), action: 'confusions' });

  // Known but not instant
  const slowKnown = seenNs.filter((n) => {
    const fs = [facets[`${n}:n2i`], facets[`${n}:i2n`]].filter((f) => f && f.reps && f.latN >= 2);
    return fs.some((f) => (fluency(f) ?? 1) < 0.45) && (know[n].r ?? 0) >= 0.85;
  });
  const insta = first.filter((r) => r.speed === 'insta');
  const slow = first.filter((r) => r.speed === 'slow');
  const acc = (rs: Review[]) => rs.filter((r) => r.rating >= 2).length / rs.length;
  if (insta.length >= 20 && slow.length >= 20) {
    const ai = acc(insta);
    const as = acc(slow);
    out.push({ id: 'insta', tone: as - ai > 0.1 ? 'warn' : 'good', title: as - ai > 0.1 ? 'You know more than you can recall instantly' : 'Your instant recall keeps up',
      body: `${pct(as)} right when you can think, ${pct(ai)} in Insta (${(instaMs / 1000).toFixed(1)} s).${slowKnown.length ? ` ${slowKnown.length} cards are remembered but slow.` : ''}`, cards: slowKnown, action: slowKnown.length ? 'list-insta' : undefined });
  } else if (slowKnown.length >= 3) {
    out.push({ id: 'slowknown', tone: 'warn', title: `${slowKnown.length} cards are known but slow`, body: `You get them right but need time: ${slowKnown.slice(0, 8).join(', ')}${slowKnown.length > 8 ? '…' : ''}. Drill them in Insta mode.`, cards: slowKnown, action: 'list-insta' });
  }

  // Time of day
  const tod = timeOfDay(reviews).filter((b) => b.n >= 25);
  if (tod.length >= 2) {
    const best = tod.reduce((a, b) => (b.acc > a.acc ? b : a));
    const worst = tod.reduce((a, b) => (b.acc < a.acc ? b : a));
    if (best.acc - worst.acc >= 0.06) out.push({ id: 'tod', tone: 'info', title: `You're sharpest ${best.name}`, body: `${pct(best.acc)} right ${best.name}, ${pct(worst.acc)} ${worst.name}. Put your reminder there.`, action: 'reminder', hour: best.hour });
  }

  // Fatigue inside a round
  const byPos = [[1, 10], [11, 20], [21, 30], [31, 999]].map(([a, b]) => first.filter((r) => r.pos >= a && r.pos <= b));
  if (byPos[0].length >= 30) {
    const base = acc(byPos[0]);
    const idx = byPos.findIndex((g, i) => i > 0 && g.length >= 20 && base - acc(g) >= 0.1);
    if (idx > 0) out.push({ id: 'fatigue', tone: 'warn', title: 'You tire after a while', body: `Accuracy falls from ${pct(base)} to ${pct(acc(byPos[idx]))} after card ${idx * 10}. Rounds of about ${idx * 10} cards suit you better.` });
  }

  // Digits (row = first digit, column = second digit of the wall)
  const digitStats: { d: number; avg: number; ns: string[] }[] = [];
  for (let d = 0; d <= 9; d++) {
    const ns = seenNs.filter((n) => n.includes(String(d)));
    if (ns.length >= 4) digitStats.push({ d, avg: avg(ns), ns });
  }
  if (digitStats.length >= 4) {
    const all = avg(seenNs);
    const w = digitStats.reduce((a, b) => (b.avg < a.avg ? b : a));
    if (all - w.avg >= 8) {
      const weakOnes = w.ns.filter((n) => (know[n].score ?? 0) < all).sort((a, b) => (know[a].score ?? 0) - (know[b].score ?? 0));
      out.push({ id: 'digit', tone: 'warn', title: `Digit ${w.d}${letters[w.d] ? ` (${letters[w.d]})` : ''} is your weak spot`, body: `Cards containing ${w.d} average ${Math.round(w.avg)} vs ${Math.round(all)} overall. Weakest: ${weakOnes.slice(0, 6).join(', ')}.`, cards: weakOnes, action: 'list' });
    }
  }

  // Picture types
  const types = new Map<string, string[]>();
  for (const n of seenNs) { const t = (cards[n]?.type || 'Other').split(' (')[0]; types.set(t, [...(types.get(t) || []), n]); }
  const ts = [...types.entries()].filter(([, ns]) => ns.length >= 5).map(([t, ns]) => ({ t, avg: avg(ns) }));
  if (ts.length >= 2) {
    const best = ts.reduce((a, b) => (b.avg > a.avg ? b : a));
    const worst = ts.reduce((a, b) => (b.avg < a.avg ? b : a));
    if (best.avg - worst.avg >= 8) out.push({ id: 'types', tone: 'info', title: `"${best.t}" pictures stick best for you`, body: `${best.t} links average ${Math.round(best.avg)}, ${worst.t} links ${Math.round(worst.avg)}. When you replace a weak picture, build it the ${best.t.toLowerCase()} way.` });
  }

  // Self-rating honesty
  const easyN = Object.values(facets).reduce((s, f) => s + f.easyN, 0);
  const easyMiss = Object.values(facets).reduce((s, f) => s + f.easyMiss, 0);
  if (easyN >= 15) {
    const hit = 1 - easyMiss / easyN;
    out.push({ id: 'calib', tone: hit >= 0.9 ? 'good' : 'warn', title: hit >= 0.9 ? 'Your "Easy" is honest' : 'Your "Easy" is too generous',
      body: hit >= 0.9 ? `After an Easy you were right next time ${pct(hit)} of the time.` : `After an Easy you missed the card next time ${pct(1 - hit)} of the time. Press Good unless it came instantly.` });
  }

  // Speed trend
  const wk = (a: number, b: number) => first.filter((r) => r.ts >= now - a * DAY && r.ts < now - b * DAY && r.rating >= 2 && r.input === 'flip').map((r) => r.recallMs);
  const thisW = wk(7, 0);
  const lastW = wk(14, 7);
  if (thisW.length >= 20 && lastW.length >= 20) {
    const ch = median(thisW) / median(lastW) - 1;
    if (Math.abs(ch) >= 0.08) out.push({ id: 'speed', tone: ch < 0 ? 'good' : 'warn', title: ch < 0 ? `${pct(-ch)} faster than last week` : `${pct(ch)} slower than last week`, body: `Typical recall ${sec(median(thisW))} now vs ${sec(median(lastW))} the week before.` });
  }

  // Abandoned rounds
  const lastS = sessions.slice(-10);
  const left = lastS.filter((s) => s.abandoned || (s.endedAt && s.answered < s.planned)).length;
  if (lastS.length >= 5 && left >= 3) out.push({ id: 'quit', tone: 'info', title: 'Rounds often end early', body: `${left} of your last ${lastS.length} rounds stopped before the end. That's fine (progress is saved), but shorter rounds may feel better.` });

  // Real-number drills
  if (drills.length) {
    const lost = new Map<string, number>();
    drills.forEach((d) => d.failed.forEach((p) => lost.set(p, (lost.get(p) || 0) + 1)));
    const worst = [...lost.entries()].filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const perfect = drills.filter((d) => d.pairsOk === d.pairs && !d.daily).reduce((m, d) => Math.max(m, d.length), 0);
    if (worst.length) out.push({ id: 'drill-lost', tone: 'warn', title: 'Pairs that break your real numbers', body: `${worst.map(([p, c]) => `${p} (${c}×)`).join(', ')}. They pass in flashcards but fall out of a story: give them a stronger action.`, cards: worst.map(([p]) => p), action: 'list' });
    else if (perfect) out.push({ id: 'drill-best', tone: 'good', title: `Longest perfect number: ${perfect} digits`, body: `From ${drills.length} real-number drill${drills.length > 1 ? 's' : ''}. Try ${perfect + 2} next.` });
  }

  // Personal memory factor
  if (kN >= 30 && Math.abs(k - 1) >= 0.1) out.push({ id: 'k', tone: 'info', title: k > 1 ? `Your memory holds ${k.toFixed(1)}× longer than average` : 'Your memory fades a little faster than average', body: k > 1 ? `Fitted from ${kN} long-gap reviews. Reviews are spaced further apart for you.` : `Fitted from ${kN} long-gap reviews (factor ${k.toFixed(2)}). Reviews come a bit sooner for you.` });

  // Untested direction
  const oneWay = seenNs.filter((n) => !(facets[`${n}:n2i`]?.reps && facets[`${n}:i2n`]?.reps));
  if (oneWay.length >= 10) out.push({ id: 'oneway', tone: 'info', title: `${oneWay.length} cards only practised one way`, body: 'Recalling a number from its picture is a separate skill. Mixed rounds test both directions.' });

  return out;
}

/** Per-card numbers for the detail sheet. */
export function cardStats(n: string, facets: Record<string, Facet>, now: number, k: number) {
  return (['n2i', 'i2n'] as const).map((dir) => {
    const f = facets[`${n}:${dir}`];
    if (!f || !f.reps) return { dir, seen: false as const };
    return {
      dir, seen: true as const, score: facetScore(f, now, k) ?? 0, r: recallNow(f, now, k) ?? 0, s: f.s, d: f.d,
      due: f.due, reps: f.reps, lapses: f.lapses, ok: f.ok, typicalMs: f.latN ? typicalMs(f) : null,
      fluency: fluency(f), instaN: f.instaN, instaOk: f.instaOk, recent: f.recent,
    };
  });
}
