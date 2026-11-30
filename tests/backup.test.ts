/* A backup from an older version, restored into this one: nothing lost, cards upgraded. Runs on an in-memory IndexedDB. */
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import UPGRADES from '../src/data/card-upgrades.json';
import { S, CARDS_V, defaultCards, fullBackup, restoreBackup } from '../src/core/store';
import type { Backup } from '../src/core/io';
import type { Card, Review } from '../src/core/types';

const from = UPGRADES.from as Record<string, { title: string; link: string }>;
/** The card list as the previous built-in version had it (no emoji yet, older titles and links). */
function oldCards(): Card[] {
  return defaultCards().map((c) => {
    const { emoji: _e, ...rest } = c;
    return from[c.n] ? { ...rest, title: from[c.n].title, link: from[c.n].link } as Card : rest as Card;
  });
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
    const cards = oldCards();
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

    // and back out again: one file carries everything, including the new tables
    const b = await fullBackup();
    expect(b.tables.reviews.length).toBe(3);
    expect(Array.isArray(b.tables.daily)).toBe(true);
    await restoreBackup(JSON.parse(JSON.stringify(b)));
    expect(S.cards['78'].title).toBe('Zebra');
    expect(S.reviews.length).toBe(3);
  });
});
