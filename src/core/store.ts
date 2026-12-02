/*
 * App state + persistence. Every answer is written to the database the moment
 * it is given, so closing the app mid-round (23/40) loses nothing.
 */
import { useEffect, useState } from 'preact/hooks';
import DEFAULT_CARDS from '../data/default-cards.json';
import UPGRADES from '../data/card-upgrades.json';
import { dayKey } from './analytics';
import * as db from './db';
import { fitK } from './fsrs';
import { repairCard, upgradeCard, type Backup, type Change } from './io';
import { applyAnswer, blankFacet, replay, type Answer, type Tuning } from './memory';
import type { Ctx } from './scheduler';
import { dailyReps, dayOf, REP_GAPS } from './daily';
import { JOURNEY_EXAMPLE, missedPairs, pairStats, peekedOften, slowPairs } from './numbers';
import type { AppEvent, Card, DailyPick, Dir, DirSetting, Drill, Facet, Focus, Meta, Mode, Review, Session, Settings, SheetRun, Speed } from './types';
import { DAY, NUMS } from './types';

export const DEFAULT_SETTINGS: Settings = {
  speed: 'slow', dir: 'mix', i2nInput: 'keypad', roundSize: 20, newShare: 0.5, newOrder: 'seq',
  rangeFrom: 0, rangeTo: 99, instaMs: 3000, readMs: 1000, retention: 0.9, maxIvDays: 365,
  letters: ['V', 'T', 'N', 'M', 'X', 'S', 'G', 'Z', 'B', 'Q'], theme: 'system', haptics: true,
  reminders: { enabled: false, times: ['09:00', '20:30'], onlyWhenDue: true, wave: true, waveSize: 10, quietFrom: '22:30', quietTo: '08:00' },
  sheet: { rows: 1, mins: 5, stops: false, journey: JOURNEY_EXAMPLE, hints: true },
};
const DEFAULT_META: Meta = { k: 1, kN: 0, kFitAt: 0, installedAt: 0, lastBackupAt: 0, schema: 1 };

export interface State {
  ready: boolean;
  error: string;
  cards: Record<string, Card>;
  facets: Record<string, Facet>;
  reviews: Review[];
  sessions: Session[];
  drills: Drill[];
  daily: Record<string, DailyPick>; // day → that day's Daily 3
  sheets: SheetRun[];               // Speed Numbers sheets, oldest first
  settings: Settings;
  meta: Meta;
  resets: Record<string, number>; // n → time its memory was reset (older reviews ignored on replay)
  firstSeen: Record<string, number>;
  v: number;
}

export const S: State = {
  ready: false, error: '', cards: {}, facets: {}, reviews: [], sessions: [], drills: [], daily: {}, sheets: [], settings: DEFAULT_SETTINGS, meta: DEFAULT_META,
  resets: {}, firstSeen: {}, v: 0,
};

const listeners = new Set<() => void>();
export function changed() { S.v++; listeners.forEach((l) => l()); }
export function useStore(): State {
  const [, set] = useState(0);
  useEffect(() => { const l = () => set((x) => x + 1); listeners.add(l); return () => { listeners.delete(l); }; }, []);
  return S;
}

let afterChange: (() => void) | null = null;
/** Hook for side effects (notification rescheduling) after data changes. */
export const onDataChange = (fn: () => void) => { afterChange = fn; };
const poke = () => { try { afterChange?.(); } catch { /* ignore */ } };

/** Version of the built-in card list (V5 = the owner's 2026-11-30 list, V6 = 2026-12-01: new emojis, 84 Bahmal yostiq). */
export const CARDS_V = UPGRADES.version;
export type UpgradeFrom = { title: string; link: string; emoji?: string };
export const UPGRADE_STEPS = UPGRADES.steps as unknown as { version: number; from: Record<string, UpgradeFrom> }[];

export const defaultCards = (): Card[] => (DEFAULT_CARDS as Omit<Card, 'updatedAt'>[]).map((c) => ({ ...c, updatedAt: 0 }));

function mergeSettings(x: Partial<Settings> | undefined): Settings {
  const s = { ...DEFAULT_SETTINGS, ...(x || {}) } as Settings;
  s.reminders = { ...DEFAULT_SETTINGS.reminders, ...(x?.reminders || {}) };
  s.sheet = { ...DEFAULT_SETTINGS.sheet, ...(x?.sheet || {}) };
  if (!Array.isArray(s.sheet.journey) || !s.sheet.journey.length) s.sheet.journey = JOURNEY_EXAMPLE.slice();
  if (!Array.isArray(s.letters) || s.letters.length !== 10) s.letters = DEFAULT_SETTINGS.letters.slice();
  return s;
}

export async function init(): Promise<void> {
  try {
    db.persistStorage();
    const [cards, facets, reviews, sessions, drills, daily, sheets, settings, meta, resets] = await Promise.all([
      db.getAll<Card>('cards'), db.getAll<Facet>('facets'), db.getAll<Review>('reviews'), db.getAll<Session>('sessions'), db.getAll<Drill>('drills'),
      db.getAll<DailyPick>('daily'), db.getAll<SheetRun>('sheets'), db.getKV<Settings>('settings'), db.getKV<Meta>('meta'), db.getKV<Record<string, number>>('resets'),
    ]);
    const byN: Record<string, Card> = {};
    const defs = Object.fromEntries(defaultCards().map((c) => [c.n, c]));
    const fixed: Card[] = [];
    cards.forEach((c) => {
      const r = repairCard(c, defs[c.n]); // older builds: no emoji; a swap that glued "title — scene" together
      if (r) fixed.push(r);
      byN[c.n] = r || c;
    });
    if (fixed.length) await db.write([{ t: 'cards', put: fixed }]);
    // a newer built-in list: upgrade every card that is still exactly as the old list had it
    const storedV = meta?.cardsV ?? (cards.length ? 4 : CARDS_V);
    const upgradedN = new Set<string>();
    const newPictures = new Set<string>();
    for (const step of UPGRADE_STEPS) {
      if (step.version <= storedV) continue; // one step per version, oldest first, so a phone several versions behind catches up
      for (const [n, from] of Object.entries(step.from)) {
        const u = byN[n] && defs[n] ? upgradeCard(byN[n], from, defs[n]) : null;
        if (!u) continue;
        upgradedN.add(n);
        byN[n] = u.card;
        if (u.newPicture) newPictures.add(n);
      }
    }
    const upgraded = [...upgradedN].map((n) => byN[n]);
    if (upgraded.length) await db.write([{ t: 'cards', put: upgraded }]);
    const missing = Object.values(defs).filter((c) => !byN[c.n]);
    if (missing.length) { await db.write([{ t: 'cards', put: missing }]); missing.forEach((c) => { byN[c.n] = c; }); }
    S.cards = byN;
    S.facets = {};
    facets.forEach((f) => { S.facets[f.id] = { ...blankFacet(f.n, f.dir), ...f }; });
    S.reviews = reviews.sort((a, b) => a.ts - b.ts);
    S.sessions = sessions.sort((a, b) => a.startedAt - b.startedAt);
    S.drills = drills.sort((a, b) => a.ts - b.ts);
    S.daily = Object.fromEntries(daily.map((d) => [d.day, d]));
    S.sheets = sheets.sort((a, b) => a.startedAt - b.startedAt);
    S.settings = mergeSettings(settings);
    S.meta = { ...DEFAULT_META, ...(meta || {}) };
    if (!S.meta.installedAt) { S.meta.installedAt = Date.now(); S.meta.cardsV ??= CARDS_V; await db.setKV('meta', S.meta); }
    S.resets = resets || {};
    if (storedV < CARDS_V) {
      if (newPictures.size) await resetMemoryOf([...newPictures], Date.now()); // answers stay in the log
      S.meta.cardsV = CARDS_V;
      await db.setKV('meta', S.meta);
      if (upgraded.length) logEvent('cards_upgrade', { from: storedV, to: CARDS_V, cards: upgraded.map((c) => c.n), newPictures: [...newPictures] });
    }
    rebuildFirstSeen();
    await closeAbandoned();
    S.ready = true;
    changed();
    await maybeRefit();
  } catch (e) {
    S.error = String((e as Error)?.message || e);
    S.ready = true;
    changed();
  }
}

function rebuildFirstSeen() {
  S.firstSeen = {};
  for (const r of S.reviews) {
    if ((S.resets[r.n] || 0) >= r.ts) continue;
    if (!(r.n in S.firstSeen)) S.firstSeen[r.n] = r.ts;
  }
}

/** Rounds left open because the app was closed: mark them, keep every answer. */
async function closeAbandoned() {
  // a sheet left running when the app closed: keep everything it logged, mark it stopped
  const runs = S.sheets.filter((r) => !r.endedAt);
  for (const r of runs) {
    const lastKey = r.recallLog[r.recallLog.length - 1]?.[0] || 0;
    const lastMove = r.memLog[r.memLog.length - 1]?.[0] || 0;
    r.endedAt = r.recallAt ? r.recallAt + lastKey : r.startedAt + lastMove;
    r.abandoned = true;
  }
  if (runs.length) await db.write([{ t: 'sheets', put: runs }]);
  const open = S.sessions.filter((s) => !s.endedAt);
  if (!open.length) return;
  for (const s of open) {
    const last = S.reviews.filter((r) => r.session === s.id).pop();
    s.endedAt = last ? last.ts : s.startedAt;
    s.abandoned = true;
  }
  await db.write([{ t: 'sessions', put: open }]);
}

export function tuning(): Tuning {
  return { k: S.meta.k, retention: S.settings.retention, maxIvDays: S.settings.maxIvDays };
}

export function ctx(now = Date.now()): Ctx {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const newToday = Object.values(S.firstSeen).filter((t) => t >= start.getTime()).length;
  return { facets: S.facets, settings: S.settings, k: S.meta.k, now, newToday, cards: S.cards, resets: S.resets, sheetPairs: sheetSignals(now) };
}

/* ---------------- Numbers (Speed Numbers sheets) ---------------- */

let sheetCache: { key: string; v: NonNullable<Ctx['sheetPairs']> } = { key: '', v: {} };
/** What the last two weeks of sheets say about each pair (for Daily 3 suggestions). */
function sheetSignals(now: number): NonNullable<Ctx['sheetPairs']> {
  const last = S.sheets[S.sheets.length - 1];
  const key = `${S.sheets.length}:${last?.endedAt || 0}:${Math.floor(now / 3_600_000)}`;
  if (sheetCache.key === key) return sheetCache.v;
  const st = pairStats(S.sheets, now - 14 * DAY);
  const v: NonNullable<Ctx['sheetPairs']> = {};
  for (const p of missedPairs(st)) v[p.n] = { miss: p.miss, slowMs: null };
  for (const p of slowPairs(st)) v[p.n] = { miss: v[p.n]?.miss || 0, slowMs: p.paceMs };
  for (const p of peekedOften(st, 2)) v[p.n] = { miss: v[p.n]?.miss || 0, slowMs: v[p.n]?.slowMs ?? null, peeks: p.peeks };
  sheetCache = { key, v };
  return v;
}

/** Write a sheet as it is now (called often while it runs, so closing the app loses nothing). */
export async function saveSheet(run: SheetRun, notify = false) {
  const i = S.sheets.findIndex((r) => r.id === run.id);
  if (i >= 0) S.sheets[i] = run; else S.sheets.push(run);
  try { await db.write([{ t: 'sheets', put: [run] }]); } catch { /* the next save retries */ }
  if (notify) { changed(); poke(); }
}

export async function logEvent(type: string, data: unknown = {}) {
  const e: AppEvent = { ts: Date.now(), type, data: JSON.stringify(data) };
  try { await db.write([{ t: 'events', add: [e] }]); } catch { /* logging must never break the app */ }
}

/* ---------------- rounds ---------------- */

export async function startSession(focus: Focus, speed: Speed, dir: DirSetting, planned: number, mode: Mode = 'round'): Promise<Session> {
  const s: Session = {
    id: `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, startedAt: Date.now(), endedAt: 0,
    focus, speed, dir, planned, answered: 0, firstTry: 0, firstOk: 0, abandoned: false, mode, correct: 0,
  };
  S.sessions.push(s);
  await db.write([{ t: 'sessions', put: [s] }]);
  return s;
}

export async function recordAnswer(session: Session, a: Answer): Promise<{ review: Review; facet: Facet; before: Facet }> {
  const id = `${a.n}:${a.dir}`;
  const before = S.facets[id] || blankFacet(a.n, a.dir);
  const { facet, review } = applyAnswer(before, a, tuning());
  S.facets[id] = facet;
  if (!(a.n in S.firstSeen)) S.firstSeen[a.n] = a.ratedAt;
  session.answered++;
  if (review.rating >= 2) session.correct = (session.correct || 0) + 1;
  if (a.repeat === 0) { session.firstTry++; if (review.rating >= 2) session.firstOk++; }
  const ids = await db.write([{ t: 'reviews', add: [review] }, { t: 'facets', put: [facet] }, { t: 'sessions', put: [session] }]);
  review.id = ids[0];
  S.reviews.push(review);
  changed();
  return { review, facet, before };
}

export async function endSession(session: Session, abandoned: boolean) {
  session.endedAt = Date.now();
  session.abandoned = abandoned && session.mode !== 'endless' && session.answered < session.planned;
  await db.write([{ t: 'sessions', put: [session] }]);
  changed();
  poke();
}

export async function recordDrill(d: Drill): Promise<Drill> {
  const ids = await db.write([{ t: 'drills', add: [d] }]);
  const row = { ...d, id: ids[0] };
  S.drills.push(row);
  changed();
  poke();
  return row;
}

/* ---------------- Daily 3 ---------------- */

export const todayPick = (now = Date.now()): DailyPick | undefined => S.daily[dayOf(now)];

export async function saveDaily(pick: DailyPick) {
  const prev = S.daily[pick.day];
  S.daily = { ...S.daily, [pick.day]: pick };
  await db.write([{ t: 'daily', put: [pick] }]);
  if (!prev || prev.cards.join() !== pick.cards.join()) logEvent('daily_pick', { day: pick.day, cards: pick.cards, why: pick.why, before: prev?.cards });
  changed();
  poke();
}

/** The next Daily 3 rep still to come today, for reminders (null when done or not started). */
export function nextDailyRep(now = Date.now()): { at: number; rep: number; total: number; cards: string[] } | null {
  const pick = todayPick(now);
  if (!pick) return null;
  const r = dailyReps(S.sessions, pick);
  if (!r.done || r.done >= REP_GAPS.length || dayOf(r.nextAt) !== pick.day) return null;
  return { at: r.nextAt, rep: r.done + 1, total: r.total, cards: pick.cards };
}

/** Best sprint score (correct answers) for the current speed. */
export function sprintBest(speed: Speed, exceptId = ''): number {
  return S.sessions.filter((s) => s.mode === 'sprint' && s.speed === speed && s.id !== exceptId).reduce((m, s) => Math.max(m, s.correct || 0), 0);
}

/* ---------------- settings & cards ---------------- */

export async function saveSettings(patch: Partial<Settings>) {
  const prev = S.settings;
  S.settings = mergeSettings({ ...prev, ...patch, reminders: { ...prev.reminders, ...(patch.reminders || {}) } });
  await db.setKV('settings', S.settings);
  logEvent('settings_change', patch);
  changed();
  poke();
}

export async function saveMeta(patch: Partial<Meta>) {
  S.meta = { ...S.meta, ...patch };
  await db.setKV('meta', S.meta);
  changed();
}

async function resetMemoryOf(ns: string[], now: number) {
  const del: string[] = [];
  for (const n of ns) {
    S.resets[n] = now;
    delete S.firstSeen[n];
    for (const d of ['n2i', 'i2n'] as Dir[]) { delete S.facets[`${n}:${d}`]; del.push(`${n}:${d}`); }
  }
  await db.write([{ t: 'facets', del }, { t: 'kv', put: [{ key: 'resets', value: S.resets }] }]);
}

export async function saveCard(card: Card, resetMemory: boolean) {
  const now = Date.now();
  const prev = S.cards[card.n];
  const next = { ...card, updatedAt: now };
  S.cards[card.n] = next;
  await db.write([{ t: 'cards', put: [next] }]);
  if (resetMemory) await resetMemoryOf([card.n], now);
  logEvent('card_edit', { n: card.n, before: prev, after: next, resetMemory });
  changed();
  poke();
}

export async function applyCardChanges(cards: Card[], changes: Change[], resetNs: string[], source: string) {
  const now = Date.now();
  await db.write([{ t: 'cards', put: cards }]);
  cards.forEach((c) => { S.cards[c.n] = c; });
  if (resetNs.length) await resetMemoryOf(resetNs, now);
  logEvent('import_cards', { source, changes, resetNs });
  changed();
  poke();
}

export async function restoreDefaultCards(ns: string[]) {
  const defs = defaultCards().filter((c) => ns.includes(c.n)).map((c) => ({ ...c, updatedAt: Date.now() }));
  await db.write([{ t: 'cards', put: defs }]);
  defs.forEach((c) => { S.cards[c.n] = c; });
  logEvent('cards_default', { ns });
  changed();
}

/* ---------------- model maintenance ---------------- */

/** Replay the whole review log through the current algorithm (after k changes, imports or restores). */
export async function recompute(): Promise<number> {
  const t = tuning();
  const groups = new Map<string, Review[]>();
  for (const r of S.reviews) {
    if ((S.resets[r.n] || 0) >= r.ts) continue;
    const id = `${r.n}:${r.dir}`;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)!.push(r);
  }
  const facets: Record<string, Facet> = {};
  for (const [id, rs] of groups) { const [n, dir] = id.split(':') as [string, Dir]; facets[id] = replay(n, dir, rs, t); }
  S.facets = facets;
  rebuildFirstSeen();
  await db.write([{ t: 'facets', clear: true, put: Object.values(facets) }]);
  changed();
  poke();
  return groups.size;
}

/** Fit the personal memory factor once a day when there is new long-gap data. */
export async function maybeRefit(force = false): Promise<{ k: number; n: number; raw: number } | null> {
  if (!force && Date.now() - S.meta.kFitAt < DAY) return null;
  const rows = S.reviews
    .filter((r) => r.elapsedDays >= 1 && r.sBefore > 0 && !(r.speed === 'insta' && r.timedOut))
    .map((r) => ({ elapsed: r.elapsedDays, s: r.sBefore, ok: r.rating >= 2 }));
  const fit = fitK(rows);
  const old = S.meta.k;
  await saveMeta({ k: fit.k, kN: fit.n, kFitAt: Date.now() });
  if (Math.abs(fit.k - old) >= 0.05) await recompute();
  return fit;
}

/* ---------------- resets, backup ---------------- */

export async function resetMemoryAll() {
  await resetMemoryOf(NUMS, Date.now());
  S.facets = {};
  await db.write([{ t: 'facets', clear: true }]);
  logEvent('reset_memory', {});
  changed();
  poke();
}

export async function eraseEverything() {
  await db.write([
    { t: 'facets', clear: true }, { t: 'reviews', clear: true }, { t: 'sessions', clear: true }, { t: 'events', clear: true }, { t: 'drills', clear: true }, { t: 'daily', clear: true }, { t: 'sheets', clear: true },
    { t: 'cards', clear: true, put: defaultCards() }, { t: 'kv', clear: true },
  ]);
  S.facets = {}; S.reviews = []; S.sessions = []; S.drills = []; S.daily = {}; S.sheets = []; S.resets = {}; S.firstSeen = {};
  S.cards = Object.fromEntries(defaultCards().map((c) => [c.n, c]));
  S.settings = mergeSettings(undefined);
  S.meta = { ...DEFAULT_META, installedAt: Date.now() };
  await db.setKV('meta', S.meta);
  changed();
  poke();
}

/** Screen preferences kept in browser storage; they travel with the backup too. */
const PREF_KEYS = ['exportDest', 'drillLen'];

/** Everything, in one file: cards, memory, every answer, rounds, drills, Daily 3, sheets, events, settings, preferences. */
export async function fullBackup(): Promise<Backup> {
  const events = await db.getAll<AppEvent>('events');
  const prefs: Record<string, string> = {};
  for (const k of PREF_KEYS) { try { const v = localStorage.getItem(k); if (v !== null) prefs[k] = v; } catch { /* private mode */ } }
  return {
    app: 'major-sys', schema: 1, exportedAt: new Date().toISOString(), appVersion: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '', prefs,
    settings: S.settings, meta: { ...S.meta, resets: S.resets },
    tables: { cards: Object.values(S.cards), facets: Object.values(S.facets), reviews: S.reviews, sessions: S.sessions, events, drills: S.drills, daily: Object.values(S.daily), sheets: S.sheets },
  };
}

/**
 * Replace everything on this phone with a backup from any version. Older backups simply lack the
 * newer tables; on the way in, cards get the current fixes and built-in upgrades (init), and
 * memory is replayed from the answers if the backup has none.
 */
export async function restoreBackup(b: Backup) {
  const t = b.tables as unknown as { cards: Card[]; facets?: Facet[]; reviews: Review[]; sessions?: Session[]; events?: AppEvent[]; drills?: Drill[]; daily?: DailyPick[]; sheets?: SheetRun[] };
  const meta = { ...DEFAULT_META, ...((b.meta as Partial<Meta>) || {}) };
  const resets = ((b.meta as { resets?: Record<string, number> })?.resets) || {};
  await db.write([
    { t: 'cards', clear: true, put: t.cards },
    { t: 'facets', clear: true, put: t.facets || [] },
    { t: 'reviews', clear: true, put: t.reviews },
    { t: 'sessions', clear: true, put: t.sessions || [] },
    { t: 'events', clear: true, put: t.events || [] },
    { t: 'drills', clear: true, put: t.drills || [] },
    { t: 'daily', clear: true, put: t.daily || [] },
    { t: 'sheets', clear: true, put: t.sheets || [] },
    { t: 'kv', clear: true, put: [{ key: 'settings', value: mergeSettings(b.settings as Settings) }, { key: 'meta', value: meta }, { key: 'resets', value: resets }] },
  ]);
  for (const [k, v] of Object.entries(b.prefs || {})) { if (PREF_KEYS.includes(k)) { try { localStorage.setItem(k, v); } catch { /* fine */ } } }
  await init();
  if (!t.facets?.length && t.reviews.length) await recompute();
  logEvent('restore_backup', { exportedAt: b.exportedAt, from: b.appVersion || '', reviews: t.reviews.length });
  poke();
}

export function practicedToday(now = Date.now()): boolean {
  const k = dayKey(now);
  const last = S.reviews[S.reviews.length - 1];
  return !!last && dayKey(last.ts) === k;
}
