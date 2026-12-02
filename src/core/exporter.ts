/* Builds the export files. Each table can go out as CSV (spreadsheets) or JSON (code / AI). */
import { cardDiagnoses } from './analytics';
import { dailyReps } from './daily';
import * as db from './db';
import { toCsv } from './io';
import { cardKnow, fluency, recallNow, typicalMs } from './memory';
import { GROUP, ROW, cellTimes, digitsPerMin, groupTimes, pairViews, peekedPairs, stopName } from './numbers';
import { S, fullBackup } from './store';
import type { AppEvent, Facet } from './types';
import { NUMS } from './types';

export type ExportId = 'card_stats' | 'reviews' | 'sessions' | 'drills' | 'sheets' | 'sheet_pairs' | 'daily' | 'facets' | 'cards' | 'events';

export const EXPORTS: { id: ExportId; label: string; desc: string }[] = [
  { id: 'card_stats', label: 'Card summary', desc: 'One row per number: strength, speed, recall chance now, lapses, mix-ups, diagnosis' },
  { id: 'reviews', label: 'Every answer', desc: 'Each card shown: time to recall, time to rate, button pressed, rating used, model before / after' },
  { id: 'sessions', label: 'Rounds', desc: 'Start, end, focus, mode (round / endless / sprint), speed, how far you got' },
  { id: 'drills', label: 'Real-number drills', desc: 'Number shown, what you typed, study and recall time, pairs lost' },
  { id: 'sheets', label: 'Number sheets', desc: 'Each Speed Numbers sheet: size, time, digits per minute, points per row, wrong pairs, peeks, and the raw logs of every finger move, peek and key' },
  { id: 'sheet_pairs', label: 'Sheet pairs', desc: 'One row per pair per sheet: time on its stop while memorising, whether you peeked, what you wrote, right or wrong, time to write it' },
  { id: 'daily', label: 'Daily 3', desc: 'One row per day: the 3 cards, why they were picked, your story, reps done, strength then and now' },
  { id: 'facets', label: 'Memory state', desc: 'Raw model state per number and direction' },
  { id: 'cards', label: 'Cards', desc: 'Picture, scene, link... (re-importable)' },
  { id: 'events', label: 'App events', desc: 'Opens, closes, reminders tapped, edits, imports, setting changes' },
];

export const localTime = (ts: number) => {
  if (!ts) return '';
  const d = new Date(ts);
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};
const r3 = (x: number | null) => (x === null ? '' : Math.round(x * 1000) / 1000);

function facetCols(f: Facet | undefined, now: number, prefix: string): Record<string, unknown> {
  if (!f || !f.reps) return { [`${prefix}_reps`]: 0 };
  return {
    [`${prefix}_reps`]: f.reps, [`${prefix}_correct`]: f.ok, [`${prefix}_lapses`]: f.lapses,
    [`${prefix}_recall_now`]: r3(recallNow(f, now, S.meta.k)), [`${prefix}_stability_days`]: r3(f.s), [`${prefix}_difficulty`]: r3(f.d),
    [`${prefix}_fluency`]: r3(fluency(f)), [`${prefix}_typical_ms`]: f.latN ? typicalMs(f) : '',
    [`${prefix}_insta`]: `${f.instaOk}/${f.instaN}`, [`${prefix}_due`]: localTime(f.due),
  };
}

export async function tableRows(id: ExportId): Promise<Record<string, unknown>[]> {
  const now = Date.now();
  switch (id) {
    case 'card_stats':
      return NUMS.map((n) => {
        const kn = cardKnow(n, S.facets, now, S.meta.k);
        const c = S.cards[n];
        const conf: Record<string, number> = {};
        for (const d of ['n2i', 'i2n']) for (const [x, k] of Object.entries(S.facets[`${n}:${d}`]?.conf || {})) conf[x] = (conf[x] || 0) + k;
        return {
          n, title: c?.title, emoji: c?.emoji, type: c?.type, risk: c?.risk, level: kn.level, score: kn.score ?? '', score_n2i: kn.n2i ?? '', score_i2n: kn.i2n ?? '',
          ...facetCols(S.facets[`${n}:n2i`], now, 'n2i'), ...facetCols(S.facets[`${n}:i2n`], now, 'i2n'),
          confused_with: Object.entries(conf).sort((a, b) => b[1] - a[1]).map(([x, k]) => `${x}×${k}`).join(' '),
          diagnosis: cardDiagnoses(n, c, S.facets, now, S.meta.k).map((d) => d.code).join(' '),
        };
      });
    case 'reviews':
      return S.reviews.map((r) => ({ time: localTime(r.ts), ...r }));
    case 'sessions':
      return S.sessions.map((s) => ({ start: localTime(s.startedAt), end: localTime(s.endedAt), minutes: s.endedAt ? Math.round((s.endedAt - s.startedAt) / 6000) / 10 : '', ...s }));
    case 'drills':
      return S.drills.map((d) => ({ time: localTime(d.ts), ...d, failed: d.failed.join(' ') }));
    case 'sheets':
      return S.sheets.map((r) => ({
        id: r.id, start: localTime(r.startedAt), rows: r.rows, digits_on_sheet: r.digits.length, limit_min: r.limitMs / 60_000,
        memorise_s: Math.round(r.memMs / 100) / 10, time_up: r.timeUp, reached: r.reached, digits_per_min: digitsPerMin(r),
        write_s: Math.round(r.recallMs / 100) / 10, written: r.written, right: r.right, score: r.score,
        row_points: r.rowPts.join(' '), row_errors: r.rowErr.join(' '), wrong_pairs: r.wrong.join(' '),
        stops_shown: r.stops, hints_on: !!r.hints, peeks: peekedPairs(r).size, peeked_pairs: [...peekedPairs(r)].map((i) => r.digits.slice(2 * i, 2 * i + 2)).join(' '),
        abandoned: r.abandoned, finger_moves: Math.max(0, r.memLog.length - 2), keys: r.recallLog.length,
        digits: r.digits, answer: r.answer,
        finger_log: r.memLog.map(([t, g]) => `${t}:${g}`).join(' '),
        key_log: r.recallLog.map(([t, c, k]) => `${t}:${c}:${k}`).join(' '),
        peek_log: (r.peekLog || []).map(([t, i, v]) => `${t}:${i}:${v}`).join(' '),
      }));
    case 'sheet_pairs': {
      const out: Record<string, unknown>[] = [];
      for (const r of S.sheets) {
        const groups = r.digits.length / GROUP;
        const gt = groupTimes(r.memLog, groups);
        const ct = cellTimes(r.recallLog, r.digits.length);
        const views = pairViews(r);
        const peekTimes: Record<number, number> = {};
        for (const [, p, v] of r.peekLog || []) if (v === 1) peekTimes[p] = (peekTimes[p] || 0) + 1;
        for (let i = 0; i < r.digits.length; i += 2) {
          const g = Math.floor(i / GROUP);
          const pair = r.digits.slice(i, i + 2);
          const got = r.answer.slice(i, i + 2);
          const wrote = got !== '__';
          out.push({
            sheet: r.id, start: localTime(r.startedAt), pos: i / 2 + 1, row: Math.floor(i / ROW) + 1, stop: g + 1, stop_name: r.stops ? stopName(r.journey, g) : '',
            pair, picture: S.cards[pair]?.title || '', reached: i < r.reached,
            stop_first_ms: gt.first[g] || '', stop_total_ms: gt.total[g] || '', stop_visits: gt.visits[g], last_stop: g === gt.last,
            hints_on: !!r.hints, peeked: peekTimes[i / 2] || 0,
            wrote: got.replace(/_/g, '·'), right: wrote ? got === pair : '', state: views[i / 2].k, swapped: views[i / 2].swap,
            write_ms: wrote && ct[i] && ct[i + 1] ? ct[i] + ct[i + 1] : '',
            abandoned: r.abandoned,
          });
        }
      }
      return out;
    }
    case 'daily':
      return Object.values(S.daily).sort((a, b) => a.day.localeCompare(b.day)).map((d) => {
        const reps = dailyReps(S.sessions, d);
        const answers = S.reviews.filter((r) => d.cards.includes(r.n) && localTime(r.ts).startsWith(d.day));
        return {
          day: d.day, cards: d.cards.join(' '), why: d.why.join(' | '), picked_at: localTime(d.pickedAt),
          reps_done: reps.done, rep_times: reps.at.map((t) => localTime(t).slice(11, 16)).join(' '),
          answers_that_day: answers.length, right_that_day: answers.filter((r) => r.rating >= 2).length,
          score_before: d.scoreBefore.map((x) => x ?? '-').join(' '),
          score_now: d.cards.map((n) => cardKnow(n, S.facets, now, S.meta.k).score ?? '-').join(' '),
          story: d.story,
        };
      });
    case 'facets':
      return Object.values(S.facets).sort((a, b) => a.id.localeCompare(b.id)).map((f) => ({ ...f, due_time: localTime(f.due), last_time: localTime(f.last) }));
    case 'cards':
      return NUMS.map((n) => S.cards[n]).filter(Boolean).map(({ n, title, emoji, scene, link, type, risk, watch, backup, notes, updatedAt }) => ({ n, title, emoji, scene, link, type, risk, watch, backup, notes, updatedAt }));
    case 'events':
      return (await db.getAll<AppEvent>('events')).map((e) => ({ time: localTime(e.ts), ...e }));
  }
}

const stamp = () => localTime(Date.now()).slice(0, 16).replace(/[-: ]/g, '').replace(/^(\d{8})/, '$1-');

export async function exportFile(id: ExportId, fmt: 'csv' | 'json'): Promise<{ name: string; text: string; mime: string }> {
  const rows = await tableRows(id);
  if (fmt === 'csv') {
    // Spreadsheets may show "07" as 7; the importer reads both.
    return { name: `major99-${id}-${stamp()}.csv`, text: toCsv(rows), mime: 'text/csv' };
  }
  return { name: `major99-${id}-${stamp()}.json`, text: JSON.stringify(rows, null, 1), mime: 'application/json' };
}

export async function backupFile(): Promise<{ name: string; text: string; mime: string }> {
  const b = await fullBackup();
  return { name: `major99-backup-${stamp()}.json`, text: JSON.stringify(b), mime: 'application/json' };
}
