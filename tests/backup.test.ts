/* A backup from an older version, restored into this one: nothing lost, cards upgraded. Runs on an in-memory IndexedDB. */
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import UPGRADES from '../src/data/card-upgrades.json';
import { S, CARDS_V, defaultCards, fullBackup, restoreBackup } from '../src/core/store';
import type { Backup } from '../src/core/io';
import type { Card, Review } from '../src/core/types';

type From = Record<string, { title: string; link: string; emoji?: string }>;
const step = (v: number) => UPGRADES.steps.find((s) => s.version === v)!.from as unknown as From;
/** The card list as built-in version 4 had it (no emoji yet, older titles and links). */
function v4Cards(): Card[] {
  const from = { ...step(6), ...step(5) }; // a card changed in both: V5's "from" is the V4 card
  return defaultCards().map((c) => {
    const { emoji: _e, ...rest } = c;
    return from[c.n] ? { ...rest, title: from[c.n].title, link: from[c.n].link } as Card : rest as Card;
  });
}
/** The card list as built-in version 5 had it. */
function v5Cards(): Card[] {
  const from = step(6);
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
  it('a V5 phone moves to V6: emojis and 84 change, the player\'s own edits stay', async () => {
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
    expect(S.meta.cardsV).toBe(6);
    expect(S.cards['84'].title).toBe('Bahmal yostiq');
    expect(S.facets['84:n2i']).toBeUndefined();                // new picture: learned fresh
    expect(S.resets['84']).toBeGreaterThan(0);
    expect(S.cards['25']).toMatchObject({ title: 'Nest One', emoji: '🌆' });
    expect(S.facets['25:n2i']?.reps).toBe(1);                  // same picture: memory kept
    expect(S.cards['74'].title).toBe('My shark');
    expect(S.cards['81'].emoji).toBe('⛩️');
    expect(S.cards['92'].title).toBe('Owl');
  });
});
