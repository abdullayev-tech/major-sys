/* A backup from an older version, restored into this one: nothing lost, cards upgraded. Runs on an in-memory IndexedDB. */
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import UPGRADES from '../src/data/card-upgrades.json';
import { S, CARDS_V, defaultCards, fullBackup, restoreBackup } from '../src/core/store';
import type { Backup } from '../src/core/io';
import type { Card, Review } from '../src/core/types';

type From = Record<string, { title: string; link: string; emoji?: string }>;
/** What changed cards looked like in version `v`: undo the newer steps, newest first (an older step wins). */
function fromAt(v: number): From {
  const steps = (UPGRADES.steps as unknown as { version: number; from: From }[]).filter((s) => s.version > v).sort((a, b) => b.version - a.version);
  return Object.assign({}, ...steps.map((s) => s.from));
}
/** The card list as built-in version 4 had it (no emoji yet, older titles and links). */
function v4Cards(): Card[] {
  const from = fromAt(4);
  return defaultCards().map((c) => {
    const { emoji: _e, ...rest } = c;
    return from[c.n] ? { ...rest, title: from[c.n].title, link: from[c.n].link } as Card : rest as Card;
  });
}
/** The card list as built-in version 5 had it. */
function v5Cards(): Card[] {
  const from = fromAt(5);
  return defaultCards().map((c) => (from[c.n] ? { ...c, ...from[c.n] } : c));
}
function answer(n: string, ts: number): Review {
  return {
    ts, session: 's1', n, dir: 'n2i', speed: 'slow', input: 'flip', pos: 1, repeat: 0, shownAt: ts - 3000, actAt: ts - 1500, ratedAt: ts, recallMs: 1500, decideMs: 1500,
    limitMs: 0, timedOut: false, answer: '', correct: true, raw: 3, rating: 3, reason: 'self', elapsedDays: -1, rBefore: -1, sBefore: 0, dBefore: 0, sAfter: 3, dAfter: 5,
    ivDays: 3, dueAfter: ts + 3 * 86_400_000, k: 1, hour: 10, weekday: 1,
  };
}

describe('moving between versions', () => {
  it('restores an old backup completely and upgrades its untouched cards', async () => {
    const t = Date.now() - 86_400_000;
    const cards = v4Cards();
    cards.find((c) => c.n === '33')!.title = 'My own Eminem'; // a card the player changed: left alone
    const old: Backup = {
      app: 'major-sys', schema: 1, exportedAt: new Date(t).toISOString(),
      settings: { speed: 'insta', dir: 'n2i', roundSize: 10 }, meta: { k: 0.91, kN: 57, kFitAt: Date.now(), installedAt: t - 9e8, resets: {} },
      tables: { cards, reviews: [answer('78', t), answer('12', t + 1), answer('33', t + 2)], sessions: [], events: [], drills: [] }, // no facets: replayed
    };
    await restoreBackup(old);
    expect(S.reviews.length).toBe(3);                         // every answer kept
    expect(S.settings).toMatchObject({ speed: 'insta', dir: 'n2i', roundSize: 10 });
    expect(S.meta.k).toBe(0.91);
    expect(S.meta.cardsV).toBe(CARDS_V);
    expect(S.cards['78']).toMatchObject({ title: 'Zebra', emoji: '🦓' }); // new picture
    expect(S.facets['78:n2i']).toBeUndefined();                // ...learned fresh (its answer stays in the log)
    expect(S.cards['12'].title).toBe('Clock');                 // same picture, shorter name
    expect(S.facets['12:n2i']?.reps).toBe(1);                  // ...memory kept
    expect(S.cards['33'].title).toBe('My own Eminem');
    expect(S.cards['00'].emoji).toBe('👓');
    expect(S.cards['84']).toMatchObject({ title: 'Bahmal yostiq', emoji: '🪶', backup: 'Tetris (1984)' }); // V5 → V6 in the same go
    expect(S.cards['48'].emoji).toBe('🗡️');

    // and back out again: one file carries everything, including the new tables
    const b = await fullBackup();
    expect(b.tables.reviews.length).toBe(3);
    expect(Array.isArray(b.tables.daily)).toBe(true);
    await restoreBackup(JSON.parse(JSON.stringify(b)));
    expect(S.cards['78'].title).toBe('Zebra');
    expect(S.reviews.length).toBe(3);
  });
  it('a V5 phone catches up to the current list: emojis, 84 and 25 change, the player\'s own edits stay', async () => {
    const t = Date.now() - 86_400_000;
    const cards = v5Cards();
    cards.find((c) => c.n === '74')!.title = 'My shark';        // edited on the phone
    cards.find((c) => c.n === '81')!.emoji = '⛩️';              // own emoji
    const old: Backup = {
      app: 'major-sys', schema: 1, exportedAt: new Date(t).toISOString(),
      settings: {}, meta: { k: 0.9, kN: 60, kFitAt: Date.now(), installedAt: t - 9e8, resets: {}, cardsV: 5 },
      tables: { cards, reviews: [answer('84', t), answer('25', t + 1)], sessions: [], events: [], drills: [] },
    };
    expect(cards.find((c) => c.n === '84')!.title).toBe('Tetris');
    await restoreBackup(old);
    expect(S.meta.cardsV).toBe(CARDS_V);
    expect(S.cards['84'].title).toBe('Bahmal yostiq');
    expect(S.facets['84:n2i']).toBeUndefined();                // new picture: learned fresh
    expect(S.resets['84']).toBeGreaterThan(0);
    expect(S.cards['25']).toMatchObject({ title: 'Nest termite', emoji: '🐜' });
    expect(S.facets['25:n2i']?.reps).toBe(1);                  // same N-S link: memory kept
    expect(S.cards['11'].watch).not.toMatch(/25/);
    expect(S.cards['74'].title).toBe('My shark');
    expect(S.cards['81'].emoji).toBe('⛩️');
    expect(S.cards['92'].title).toBe('Owl');
    expect(S.cards['71']).toMatchObject({ title: 'Zontik', emoji: '☂️' }); // V8
    expect(S.cards['09'].watch).not.toMatch(/71/);
  });
  it('V7 to V8: 71 becomes Zontik and is learned fresh, unless the player renamed it', async () => {
    const t = Date.now() - 86_400_000;
    const make = (edit: boolean): Backup => {
      const cards = defaultCards().map((c) => (c.n === '71'
        ? { ...c, title: edit ? 'My fox' : 'Nick Wilde', link: 'Zootopia spells Z-T', emoji: '👔' }
        : c.n === '09' ? { ...c, watch: 'Nick Wilde at 71 is also a fox: Kurama is the giant orange one with nine tails.' } : c));
      return {
        app: 'major-sys', schema: 1, exportedAt: new Date(t).toISOString(),
        settings: {}, meta: { k: 0.9, kN: 60, kFitAt: Date.now(), installedAt: t - 9e8, resets: {}, cardsV: 7 },
        tables: { cards, reviews: [answer('71', t), answer('09', t + 1)], sessions: [], events: [], drills: [] },
      };
    };
    await restoreBackup(make(false));
    expect(S.cards['71']).toMatchObject({ title: 'Zontik', emoji: '☂️', link: 'Zontik sounds like Z-T (zon-TIK)' });
    expect(S.facets['71:n2i']).toBeUndefined();                // new picture: learned fresh
    expect(S.cards['09'].watch).toBe('Kurama is the giant orange fox with nine tails.');
    expect(S.facets['09:n2i']?.reps).toBe(1);                  // same picture: memory kept
    await restoreBackup(make(true));
    expect(S.cards['71'].title).toBe('My fox');                // the player's own card stays
  });
  it('sheets travel in the one backup file, every logged action included', async () => {
    const sheet = {
      id: 'nx1', startedAt: 1000, recallAt: 60_000, endedAt: 90_000, rows: 1, limitMs: 300_000, digits: '1234'.repeat(10), stops: true, journey: ['Eshik'],
      memMs: 59_000, timeUp: false, reached: 8, answer: '12345'.padEnd(40, '_'), recallMs: 30_000, score: 5, right: 5, written: 5, rowPts: [5], rowErr: [0], wrong: [],
      memLog: [[0, 0], [3000, 1], [59_000, -1]] as [number, number][], recallLog: [[900, 0, '1'], [1300, 1, '2']] as [number, number, string][], abandoned: false,
    };
    const b = await fullBackup();
    b.tables.sheets = [sheet];
    await restoreBackup(JSON.parse(JSON.stringify(b)));
    expect(S.sheets).toHaveLength(1);
    expect(S.sheets[0].memLog).toEqual(sheet.memLog);
    expect(S.sheets[0].recallLog[1]).toEqual([1300, 1, '2']);
    const again = await fullBackup();
    expect((again.tables.sheets as unknown[]).length).toBe(1);
  });
});
