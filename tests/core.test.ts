import { describe, expect, it } from 'vitest';
import { fitK, initD, initS, intervalFor, retrievability, step, shortS } from '../src/core/fsrs';
import { applyAnswer, blankFacet, cardKnow, decideRating, replay, type Answer, type Tuning } from '../src/core/memory';
import { buildRound, dueList, forecast, requeue, type Ctx } from '../src/core/scheduler';
import { diffCards, normNum, parseCards, parseCsv, toCsv } from '../src/core/io';
import { planReminders, inQuiet } from '../src/core/notify';
import { DEFAULT_SETTINGS, defaultCards } from '../src/core/store';
import type { Card, Facet, Rating, Settings } from '../src/core/types';
import { DAY } from '../src/core/types';

const T: Tuning = { k: 1, retention: 0.9, maxIvDays: 365 };
const t0 = new Date('2026-01-05T10:00:00').getTime();

function ans(p: Partial<Answer>): Answer {
  return {
    session: 's1', n: '07', dir: 'n2i', speed: 'slow', input: 'flip', pos: 1, repeat: 0,
    shownAt: t0, actAt: t0 + 1200, ratedAt: t0 + 1800, limitMs: 0, timedOut: false, answer: '', correct: true, raw: 3, ...p,
  };
}
/** Review a facet with a rating at time `at` (slow flip, given recall time). */
function rev(f: Facet, raw: Rating, at: number, ms = 1200): Facet {
  return applyAnswer(f, ans({ n: f.n, dir: f.dir, shownAt: at, actAt: at + ms, ratedAt: at + ms + 500, raw, correct: raw > 1 }), T).facet;
}
function ctxOf(facets: Record<string, Facet>, now: number, s: Partial<Settings> = {}): Ctx {
  return { facets, settings: { ...DEFAULT_SETTINGS, ...s }, k: 1, now, newToday: 0 };
}

describe('FSRS-5', () => {
  it('starts from the published defaults', () => {
    expect(initS(1)).toBeCloseTo(0.40255);
    expect(initS(3)).toBeCloseTo(3.173);
    expect(initS(4)).toBeCloseTo(15.69105);
    expect(initD(3)).toBeGreaterThan(initD(4));
  });
  it('R(S) = 90 % and the interval at 90 % equals S', () => {
    expect(retrievability(10, 10)).toBeCloseTo(0.9, 6);
    expect(intervalFor(10, 0.9)).toBeCloseTo(10, 6);
    expect(intervalFor(10, 0.8)).toBeGreaterThan(10);
  });
  it('success grows stability, a lapse shrinks it', () => {
    const a = step(null, 3, t0);
    const b = step({ s: a.s, d: a.d, last: t0 }, 3, t0 + 3 * DAY);
    expect(b.s).toBeGreaterThan(a.s * 2);
    const c = step({ s: b.s, d: b.d, last: t0 + 3 * DAY }, 1, t0 + 20 * DAY);
    expect(c.s).toBeLessThan(b.s);
    expect(c.d).toBeGreaterThan(b.d);
  });
  it('two Easy answers push a card months away', () => {
    const a = step(null, 4, t0);
    const b = step({ s: a.s, d: a.d, last: t0 }, 4, t0 + Math.round(a.s) * DAY);
    expect(b.s).toBeGreaterThan(90);
  });
  it('same-day drilling cannot inflate a strong card', () => {
    let s = 30;
    for (let i = 0; i < 10; i++) s = shortS(s, 3);
    expect(s).toBeLessThan(31);
    expect(shortS(3, 1)).toBeLessThan(3);
  });
  it('fits the personal factor k from data', () => {
    const rows: { elapsed: number; s: number; ok: boolean }[] = [];
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 2000; i++) {
      const s = 2 + rnd() * 30;
      const el = 1 + rnd() * 40;
      rows.push({ elapsed: el, s, ok: rnd() < retrievability(el, s * 2) });
    }
    const fit = fitK(rows);
    expect(fit.raw).toBeGreaterThan(1.7);
    expect(fit.raw).toBeLessThan(2.3);
    expect(fit.k).toBeGreaterThan(1.6);
    expect(fitK(rows.slice(0, 10)).k).toBe(1);
  });
});

describe('rating policy', () => {
  it('slow Easy counts as Good', () => {
    expect(decideRating(ans({ raw: 4, actAt: t0 + 9000 })).rating).toBe(3);
  });
  it('instant Easy gets a bonus', () => {
    const d = decideRating(ans({ raw: 4, actAt: t0 + 900 }));
    expect(d.rating).toBe(4);
    expect(d.bonus).toBeGreaterThan(1);
  });
  it('insta timeout is a miss', () => {
    expect(decideRating(ans({ speed: 'insta', timedOut: true, correct: false, raw: 0, limitMs: 3000, actAt: t0 + 3000 })).rating).toBe(1);
  });
  it('insta fast recall = Easy, slower = Good', () => {
    expect(decideRating(ans({ speed: 'insta', limitMs: 3000, actAt: t0 + 1000, raw: 3 })).rating).toBe(4);
    expect(decideRating(ans({ speed: 'insta', limitMs: 3000, actAt: t0 + 2400, raw: 3 })).rating).toBe(3);
  });
  it('Picture → Number is graded by correctness and speed', () => {
    expect(decideRating(ans({ dir: 'i2n', input: 'keypad', actAt: t0 + 1500, answer: '07', raw: 0 })).rating).toBe(4);
    expect(decideRating(ans({ dir: 'i2n', input: 'keypad', actAt: t0 + 8000, answer: '07', raw: 0 })).rating).toBe(2);
    expect(decideRating(ans({ dir: 'i2n', input: 'keypad', correct: false, answer: '25', raw: 0 })).rating).toBe(1);
  });
});

describe('memory updates', () => {
  it('records confusions, lapses and fluency', () => {
    let f = blankFacet('47', 'i2n');
    f = applyAnswer(f, ans({ n: '47', dir: 'i2n', input: 'keypad', answer: '47', raw: 0 }), T).facet;
    f = applyAnswer(f, ans({ n: '47', dir: 'i2n', input: 'keypad', answer: '87', correct: false, raw: 0, shownAt: t0 + 5 * DAY, actAt: t0 + 5 * DAY + 3000, ratedAt: t0 + 5 * DAY + 3500 }), T).facet;
    expect(f.conf['87']).toBe(1);
    expect(f.lapses).toBe(1);
    expect(f.latN).toBe(1);
  });
  it('replay rebuilds the same state as live updates', () => {
    let f = blankFacet('07', 'n2i');
    const logs = [];
    const plan: [Rating, number][] = [[3, 0], [1, 2], [3, 2.2], [4, 6], [3, 30]];
    for (const [g, d] of plan) {
      const a = ans({ raw: g, correct: g > 1, shownAt: t0 + d * DAY, actAt: t0 + d * DAY + 1300, ratedAt: t0 + d * DAY + 1900 });
      const r = applyAnswer(f, a, T);
      f = r.facet;
      logs.push(r.review);
    }
    const g = replay('07', 'n2i', logs, T);
    expect(g.s).toBeCloseTo(f.s, 8);
    expect(g.d).toBeCloseTo(f.d, 8);
    expect(g.due).toBe(f.due);
  });
});

describe('round building', () => {
  it('never comes back empty: when nothing is due, the weakest known cards are served, instant-Easy ones last', () => {
    const facets: Record<string, Facet> = {};
    for (let i = 0; i < 100; i++) {
      const n = String(i).padStart(2, '0');
      const f = rev(blankFacet(n, 'n2i'), i === 42 ? 2 : 4, t0, i === 42 ? 5000 : 800);
      facets[f.id] = f;
    }
    const round = buildRound(ctxOf(facets, t0 + DAY, { dir: 'n2i' }), { focus: 'smart', size: 20 });
    expect(round.length).toBe(20);
    expect(round.every((q) => q.why === 'extra practice')).toBe(true);
    expect(round[0].n).toBe('42'); // the one rated Hard is the weakest
  });
  it('due cards first, most forgotten first, then new cards share the free room with extra practice', () => {
    const facets: Record<string, Facet> = {};
    for (const [n, ago] of [['00', 10], ['01', 30], ['02', 1]] as [string, number][]) {
      const f = rev(blankFacet(n, 'n2i'), 3, t0 - ago * DAY);
      facets[f.id] = f;
    }
    const c = ctxOf(facets, t0, { dir: 'n2i', newShare: 0.5 });
    expect(dueList(c, 'n2i').map((d) => d.n)).toEqual(['01', '00']);
    const round = buildRound(c, { focus: 'smart', size: 20, rnd: () => 0.3 });
    expect(round.length).toBe(20);
    expect(round.filter((q) => q.isNew).length).toBe(17); // 2 due + 1 extra (02) + rest new, since few cards are known
    expect(round.find((q) => q.isNew)!.n).toBe('03');
    const all = buildRound(ctxOf(facets, t0, { dir: 'n2i', newShare: 1 }), { focus: 'smart', size: 10 });
    expect(all.filter((q) => q.isNew).length).toBe(8);
  });
  it('new, range and weak focus have no caps', () => {
    const c = ctxOf({}, t0);
    expect(buildRound(c, { focus: 'new', size: 30 }).length).toBe(30);
    expect(buildRound(c, { focus: 'range', size: 100, from: 50, to: 99 }).length).toBe(50);
    const facets: Record<string, Facet> = {};
    for (let i = 0; i < 40; i++) { const f = rev(blankFacet(String(i).padStart(2, '0'), 'n2i'), 4, t0, 700); facets[f.id] = f; }
    expect(buildRound(ctxOf(facets, t0 + 1000), { focus: 'weak', size: 30 }).length).toBe(30);
  });
  it('excluded cards stay out (endless mode never repeats the last few)', () => {
    const r = buildRound(ctxOf({}, t0), { focus: 'smart', size: 5, exclude: ['00', '01'] });
    expect(r.map((q) => q.n)).not.toContain('00');
    expect(r.map((q) => q.n)).not.toContain('01');
  });
  it('new cards continue past the chosen range instead of stopping', () => {
    const c = ctxOf({}, t0, { rangeFrom: 0, rangeTo: 4 });
    expect(buildRound(c, { focus: 'new', size: 8 }).map((q) => q.n)).toEqual(['00', '01', '02', '03', '04', '05', '06', '07']);
  });
  it('mixed rounds test the untested direction of known cards right away', () => {
    const f = rev(blankFacet('10', 'n2i'), 3, t0 - 60_000);
    const c = ctxOf({ [f.id]: f }, t0, { dir: 'mix', newShare: 0 });
    const r = buildRound(c, { focus: 'smart', size: 1 });
    expect(r).toEqual([expect.objectContaining({ n: '10', dir: 'i2n' })]);
  });
  it('a miss keeps coming back until you get it', () => {
    const q = Array.from({ length: 10 }, (_, i) => ({ n: String(i).padStart(2, '0'), dir: 'n2i' as const, isNew: false, repeat: 0, why: '' }));
    const q2 = requeue(q, 0, q[0], true);
    expect(q2[4].n).toBe('00');
    expect(q2[4].repeat).toBe(1);
    const q3 = requeue(q2, 4, q2[4], true);
    expect(q3.length).toBe(12);
    expect(requeue(q3, 10, { ...q3[10], repeat: 7 }, true).length).toBe(13);
    expect(requeue(q3, 0, q3[0], false).length).toBe(12);
  });
  it('forecasts due cards per day', () => {
    const f = rev(blankFacet('05', 'n2i'), 3, t0);
    const fc = forecast(ctxOf({ [f.id]: f }, t0), 14);
    expect(fc.reduce((a, b) => a + b, 0)).toBe(1);
    expect(fc[0]).toBe(0);
  });
  it('card level needs both memory and time', () => {
    const f = rev(blankFacet('05', 'n2i'), 4, t0, 700);
    expect(cardKnow('05', { [f.id]: f }, t0 + 1000, 1).level).not.toBe('mastered');
  });
});

describe('import / export', () => {
  it('parses CSV with quotes, BOM, semicolons and Excel-stripped zeros', () => {
    const csv = '﻿n;title;scene\r\n7;"Octopus; big";"says ""hi"""\n05;Starfish;\n';
    expect(parseCsv(csv)[1]).toEqual(['7', 'Octopus; big', 'says "hi"']);
    const r = parseCards(csv);
    expect(r.errors).toEqual([]);
    expect(r.rows.map((x) => x.n)).toEqual(['05', '07']);
  });
  it('round-trips through toCsv', () => {
    const rows = [{ n: '07', title: 'A, "b"', conf: { '12': 2 } }];
    const back = parseCsv(toCsv(rows));
    expect(back[1][1]).toBe('A, "b"');
    expect(JSON.parse(back[1][2])).toEqual({ '12': 2 });
  });
  it('accepts many JSON shapes and field names', () => {
    expect(parseCards('[{"number": 7, "name": "Nose", "connection": "shape"}]').rows[0]).toMatchObject({ n: '07', title: 'Nose', link: 'shape' });
    expect(parseCards('{"cards":[{"n":"99","title":"Dog"}]}').rows[0].title).toBe('Dog');
    expect(parseCards('{"12": {"title": "Clock"}}').rows[0]).toMatchObject({ n: '12', title: 'Clock' });
    expect(parseCards('```json\n[{"n":"01","img":"Neo — dodging"}]\n```').rows[0]).toMatchObject({ title: 'Neo', scene: 'dodging' });
    expect(parseCards('[{"n":"100"}]').errors.length).toBe(1);
    expect(normNum('7.0')).toBe('07');
  });
  it('patch keeps empty fields, replace clears them, "-" clears in both', () => {
    const cur: Record<string, Card> = Object.fromEntries(defaultCards().map((c) => [c.n, c]));
    const rows = [{ n: '00', title: 'Glasses', watch: '' }, { n: '01', backup: '-' }];
    const p = diffCards(cur, rows, 'patch');
    expect(p.map((c) => `${c.n}.${c.field}`)).toEqual(['00.title']); // 01 has no backup, so "-" changes nothing
    const r = diffCards(cur, [{ n: '00', title: 'Glasses' }], 'replace');
    expect(r.some((c) => c.field === 'scene' && c.to === '')).toBe(true);
    expect(diffCards(cur, [{ n: '00', watch: '-' }], 'patch')[0]).toMatchObject({ field: 'watch', to: '' });
  });
});

describe('reminders', () => {
  const R = { ...DEFAULT_SETTINGS.reminders, enabled: true, times: ['09:00', '20:30'] };
  const opts = { now: t0, practicedToday: false, streak: 0, secPerCard: 6, newLeft: false };
  it('plans nothing when nothing will be due and no new cards', () => {
    expect(planReminders(ctxOf({}, t0), R, opts)).toEqual([]);
  });
  it('reminds when cards come due, with a count', () => {
    const facets: Record<string, Facet> = {};
    for (let i = 0; i < 12; i++) { const f = rev(blankFacet(String(i).padStart(2, '0'), 'n2i'), 3, t0 - 2 * DAY); facets[f.id] = f; }
    const plan = planReminders(ctxOf(facets, t0), R, opts);
    expect(plan.length).toBeGreaterThan(0);
    expect(plan[0].title).toMatch(/ready to review/);
    expect(plan.filter((p) => p.kind === 'wave').length).toBe(0); // the 20:30 reminder covers it
    expect(new Set(plan.map((p) => p.id)).size).toBe(plan.length);
  });
  it('adds a wave ping when the next reminder is far away', () => {
    const facets: Record<string, Facet> = {};
    for (let i = 0; i < 12; i++) { const f = rev(blankFacet(String(i).padStart(2, '0'), 'n2i'), 3, t0 - 2 * DAY); facets[f.id] = f; }
    const plan = planReminders(ctxOf(facets, t0), { ...R, times: ['07:00'] }, opts);
    const wave = plan.find((p) => p.kind === 'wave');
    expect(wave).toBeTruthy();
    expect(inQuiet(wave!.at, R)).toBe(false);
  });
  it('quiet hours wrap past midnight', () => {
    expect(inQuiet(new Date('2026-01-05T23:00:00').getTime(), R)).toBe(true);
    expect(inQuiet(new Date('2026-01-05T07:59:00').getTime(), R)).toBe(true);
    expect(inQuiet(new Date('2026-01-05T12:00:00').getTime(), R)).toBe(false);
  });
});

describe('picture → number does not give the answer away', async () => {
  const { maskNumber } = await import('../src/ui/Session');
  it('hides the number in the text', () => {
    expect(maskNumber('Energy drink 18+', '18')).toBe('Energy drink ··+');
    expect(maskNumber('the Su-27 jet rearing up', '27')).toBe('the Su-·· jet rearing up');
    expect(maskNumber('The 6-7 meme kid', '67')).toBe('The ·· meme kid');
    expect(maskNumber('a bundle of 13 arrows', '13')).toBe('a bundle of ·· arrows');
    expect(maskNumber('Mercedes G63', '63')).toBe('Mercedes G··');
    expect(maskNumber('launched in 1957', '57')).toBe('launched in 1957');
    expect(maskNumber('Agent 007 and 7 dwarfs', '07')).toBe('Agent 007 and · dwarfs'); // 3-digit numbers stay
  });
});
