import { describe, expect, it } from 'vitest';
import { cellTimes, groupTimes, missedPairs, nextSize, pairStats, pairViews, peekedOften, peekedPairs, scoreSheet, sheetFacts, slowPairs, wrongPairs } from '../src/core/numbers';
import { rankForDaily } from '../src/core/daily';
import { applyAnswer, blankFacet } from '../src/core/memory';
import { DEFAULT_SETTINGS } from '../src/core/store';
import type { Facet, SheetRun } from '../src/core/types';
import { NUMS } from '../src/core/types';

const D40 = '5033959839554796318739187129046424373639';
const D80 = D40 + '6913448921721627060686302832931659434814';

function run(p: Partial<SheetRun>): SheetRun {
  const digits = p.digits || D80;
  return {
    id: 'n1', startedAt: 1_000, recallAt: 200_000, endedAt: 300_000, rows: digits.length / 40, limitMs: 300_000, digits, stops: false, journey: [],
    memMs: 199_000, timeUp: false, reached: digits.length, answer: digits, recallMs: 100_000, score: 0, right: 0, written: 0, rowPts: [], rowErr: [], wrong: [],
    memLog: [[0, 0]], recallLog: [], abandoned: false, ...p,
  };
}
const swap = (s: string, i: number, d: string) => s.slice(0, i) + d + s.slice(i + 1);

describe('Speed Numbers scoring (competition rules)', () => {
  it('a clean row is 40, one mistake 20, two or more 0', () => {
    expect(scoreSheet(D80, D80).score).toBe(80);
    const one = swap(D80, 3, '0');
    expect(scoreSheet(D80, one).rows.map((r) => r.pts)).toEqual([20, 40]);
    const two = swap(swap(D80, 3, '0'), 7, '0');
    expect(scoreSheet(D80, two).rows.map((r) => r.pts)).toEqual([0, 40]);
  });
  it('a gap inside a row counts as a mistake; the last row counts only what was written', () => {
    const gap = swap(D80, 10, '_');
    expect(scoreSheet(D80, gap).rows[0]).toMatchObject({ err: 1, pts: 20 });
    const part = D40 + D80.slice(40, 64) + '_'.repeat(16); // 24 digits of row 2
    expect(scoreSheet(D80, part)).toMatchObject({ score: 64, right: 64, written: 64 });
    expect(scoreSheet(D80, swap(part, 50, '0')).rows[1]).toMatchObject({ upto: 24, err: 1, pts: 12 });
    expect(scoreSheet(D80, '_'.repeat(80))).toMatchObject({ score: 0, written: 0, rows: [] });
  });
  it('lists the pairs written wrong or left blank', () => {
    const a = swap(swap(D80, 1, '9'), 6, '_').slice(0, 10) + '_'.repeat(70);
    expect(wrongPairs(D80, a)).toEqual([`50>59`, `98>_8`]);
  });
});

describe('reading the action logs', () => {
  it('time per stop from the finger log; the stop where memorising ended is marked', () => {
    const gt = groupTimes([[0, 0], [2000, 1], [5000, 2], [6000, 1], [7000, 3], [9000, -1]], 20);
    expect(gt.first.slice(0, 4)).toEqual([2000, 3000, 1000, 2000]);
    expect(gt.total[1]).toBe(4000);
    expect(gt.visits[1]).toBe(2);
    expect(gt.last).toBe(3);
    expect(gt.moves).toBe(4);
  });
  it('time to write each digit back', () => {
    expect(cellTimes([[1500, 0, '5'], [1900, 1, '0'], [5000, 2, '3'], [5200, 2, 'x'], [6000, 2, '4']], 4)).toEqual([1500, 400, 800, 0]);
  });
  it('finds the pair that keeps being written wrong, and the one that is slow to place', () => {
    const runs: SheetRun[] = [];
    for (let k = 0; k < 6; k++) {
      // 40 digits, 10 stops; stops containing 78 take 6 s, the rest 2 s
      let digits = '';
      const pairs = ['78', ...NUMS.slice(10 + k * 3, 10 + k * 3 + 19)];
      for (const p of pairs) digits += p;
      const log: [number, number][] = [];
      let t = 0;
      for (let g = 0; g < 10; g++) { log.push([t, g]); t += digits.slice(g * 4, g * 4 + 4).includes('78') && g === 0 ? 6000 : 2000; }
      log.push([t, -1]);
      const answer = '79' + digits.slice(2); // 78 written as 79 every time
      runs.push(run({ id: `n${k}`, digits, rows: 1, answer, memLog: log }));
    }
    const st = pairStats(runs);
    expect(st['78']).toMatchObject({ seen: 6, miss: 6 });
    expect(st['78'].misses[0]).toBe('79');
    expect(missedPairs(st)[0].n).toBe('78');
    expect(slowPairs(st)[0]?.n).toBe('78');
    expect(st['78'].paceMs!).toBeGreaterThan(3000);
  });
  it('suggests the next size only after a clean full sheet', () => {
    expect(nextSize([run({ digits: D40, rows: 1, answer: D40, written: 40, right: 40 })], 1)).toBe(2);
    expect(nextSize([run({ digits: D40, rows: 1, answer: D40, written: 40, right: 39 })], 1)).toBeNull();
    expect(nextSize([run({ digits: D40, rows: 1, answer: D40, written: 20, right: 20 })], 1)).toBeNull();
  });
});

describe('sheets feed the Daily 3 suggestions', () => {
  it('a pair written wrong on sheets is suggested, with the reason', () => {
    const facets: Record<string, Facet> = {};
    for (const n of ['10', '78']) {
      const t = Date.now() - 2 * 86_400_000;
      const f = applyAnswer(blankFacet(n, 'n2i'), { session: 's', n, dir: 'n2i', speed: 'slow', input: 'flip', pos: 1, repeat: 0, shownAt: t, actAt: t + 1500, ratedAt: t + 2000, limitMs: 0, timedOut: false, answer: '', correct: true, raw: 3 }, { k: 1, retention: 0.9, maxIvDays: 365 }).facet;
      facets[f.id] = f;
    }
    const c = { facets, settings: DEFAULT_SETTINGS, k: 1, now: Date.now(), newToday: 0, sheetPairs: { '78': { miss: 3, slowMs: null } } };
    const top = rankForDaily(c)[0];
    expect(top).toMatchObject({ n: '78', why: 'Written wrong on sheets 3×' });
  });
});

describe('picture hints and the result screen', () => {
  // the lab's sample: 2 rows, reached 64 digits; 47 written as 41, 57 as 75, stop 14 left empty; peeked 47, 99, 46, 68
  const digits = '78924705386114992683703155086319428710642946910357228540167334680295491177503624';
  const answer = '7892410538611499268370315508631942871064294691037522____16733468' + '_'.repeat(16);
  const peekLog: [number, number, number][] = [[3000, 2, 1], [3500, 2, 0], [9000, 7, 1], [40000, 21, 1], [60000, 31, 1], [60500, 31, 0], [61000, 31, 1]];
  const r = run({ digits, answer, reached: 64, hints: true, peekLog });

  it('a pair counts as peeked once, however often it was shown', () => {
    expect([...peekedPairs(r)].sort((a, b) => a - b)).toEqual([2, 7, 21, 31]);
    expect(peekedPairs(run({})).size).toBe(0); // sheets from before hints
  });
  it('says how each pair came back', () => {
    const v = pairViews(r);
    expect(v[0]).toMatchObject({ want: '78', k: 'ok', peeked: false });
    expect(v[2]).toMatchObject({ want: '47', got: '41', k: 'bad', peeked: true, swap: false });
    expect(v[7]).toMatchObject({ want: '99', k: 'peek' });
    expect(v[24]).toMatchObject({ want: '57', got: '75', k: 'bad', swap: true });
    expect(v[26]).toMatchObject({ want: '85', k: 'empty' });
    expect(v[32]).toMatchObject({ want: '02', k: 'not' });
    // stopped while memorising: nothing was asked back, so nothing is "empty"
    expect(pairViews(run({ digits, answer: '_'.repeat(80), reached: 64, recallAt: 0 })).every((x) => x.k === 'not')).toBe(true);
  });
  it('finds what cost points', () => {
    const f = sheetFacts(r);
    expect(f.lost).toBe(44); // clean it would be 40 + 24, it scored 20
    expect(f.rowsHalved).toEqual([0]);
    expect(f.peekWrong.map((x) => x.want)).toEqual(['47']);
    expect(f.swaps.map((x) => x.want)).toEqual(['57']);
    expect(f.mixes).toEqual([]);
    expect(f.lostStops).toEqual([13]);
    expect(f.empties).toEqual([]);
    expect(f.peekRight.map((x) => x.want)).toEqual(['99', '46', '68']);
  });
  it('counts peeks per pair across sheets', () => {
    const st = pairStats([r, { ...r, id: 'n2' }]);
    expect(st['47']).toMatchObject({ peeks: 2, peekMiss: 2 });
    expect(st['99']).toMatchObject({ peeks: 2, peekMiss: 0 });
    expect(peekedOften(st).map((p) => p.n).slice(0, 1)).toEqual(['47']);
  });
});
