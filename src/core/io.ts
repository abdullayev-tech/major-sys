/*
 * Export every table as CSV or JSON, import / patch cards, full backup + restore.
 */
import type { Card } from './types';
import { NUMS } from './types';

export const CARD_FIELDS = ['n', 'title', 'emoji', 'scene', 'link', 'type', 'risk', 'watch', 'backup', 'notes'] as const;
export type CardField = (typeof CARD_FIELDS)[number];
export const EDITABLE: Exclude<CardField, 'n'>[] = ['title', 'emoji', 'scene', 'link', 'type', 'risk', 'watch', 'backup', 'notes'];

/* ---------------- CSV ---------------- */

function cell(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: Record<string, unknown>[], columns?: string[]): string {
  const cols = columns || [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const lines = [cols.join(',')];
  for (const r of rows) lines.push(cols.map((c) => cell(r[c])).join(','));
  return '﻿' + lines.join('\r\n') + '\r\n'; // BOM so Excel reads UTF-8 (Uzbek letters, emoji)
}

/** RFC 4180 parser. Detects , ; or tab as the delimiter. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] || '';
  const delim = [',', ';', '\t'].reduce((best, d) => (firstLine.split(d).length > firstLine.split(best).length ? d : best), ',');
  const rows: string[][] = [];
  let row: string[] = [];
  let f = '';
  let q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) {
      if (ch === '"') { if (src[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += ch;
    } else if (ch === '"' && f === '') q = true;
    else if (ch === delim) { row.push(f); f = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(f); f = '';
      if (row.some((x) => x !== '')) rows.push(row);
      row = [];
    } else f += ch;
  }
  row.push(f);
  if (row.some((x) => x !== '')) rows.push(row);
  return rows;
}

/* ---------------- card import ---------------- */

const ALIASES: Record<string, CardField> = {
  n: 'n', number: 'n', num: 'n', id: 'n', no: 'n', raqam: 'n', son: 'n',
  title: 'title', name: 'title', picture: 'title', image: 'title', img: 'title', word: 'title', rasm: 'title', nom: 'title',
  emoji: 'emoji', icon: 'emoji', symbol: 'emoji', emojis: 'emoji',
  scene: 'scene', action: 'scene', description: 'scene', desc: 'scene', story: 'scene', sahna: 'scene',
  link: 'link', connection: 'link', why: 'link', reason: 'link', association: 'link', bog: 'link', boglanish: 'link',
  type: 'type', kind: 'type', category: 'type', tur: 'type', link_type: 'type', image_type: 'type',
  risk: 'risk', confusion_risk: 'risk', xavf: 'risk',
  watch: 'watch', warning: 'watch', watch_out: 'watch', confusion: 'watch', note_confusion: 'watch',
  backup: 'backup', alt: 'backup', alternative: 'backup', backup_image: 'backup', zaxira: 'backup',
  notes: 'notes', note: 'notes', comment: 'notes', izoh: 'notes',
};
/** "No.", "Watch out", "Link type", "bog'lanish" → no, watch_out, link_type, boglanish */
const keyOf = (k: string) => ALIASES[k.trim().toLowerCase().replace(/['’`]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')];

export function normNum(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim().replace(/^#/, '');
  if (!/^\d{1,2}(\.0+)?$/.test(s)) return null;
  const x = parseInt(s, 10);
  return x >= 0 && x <= 99 ? String(x).padStart(2, '0') : null;
}

export function normRisk(v: string): string {
  const s = v.trim().toLowerCase();
  if (!s || s === 'none' || s === 'low' || s === '-') return '';
  if (s.startsWith('h') || s === 'yuqori') return 'High';
  if (s.startsWith('m') || s === "o'rta" || s === 'orta') return 'Medium';
  return v.trim();
}

export type Incoming = Partial<Record<CardField, string>> & { n: string };

export interface ParseResult { rows: Incoming[]; errors: string[]; format: 'json' | 'csv' }

function fromObject(o: Record<string, unknown>, where: string, errors: string[]): Incoming | null {
  const out: Partial<Record<CardField, string>> = {};
  let img: string | null = null;
  for (const [k, v] of Object.entries(o)) {
    if (k.trim().toLowerCase() === 'img' && typeof v === 'string' && v.includes(' — ')) { img = v; continue; }
    const f = keyOf(k);
    if (!f) continue;
    if (v === null || v === undefined) continue;
    out[f] = typeof v === 'string' ? v : String(v);
  }
  if (img) {
    const i = img.indexOf(' — ');
    out.title ??= img.slice(0, i);
    out.scene ??= img.slice(i + 3);
  }
  // spreadsheets often keep the picture and its scene in one "Image" column: "Zebra — galloping..."
  if (out.title?.includes(' — ') && out.scene === undefined) {
    const i = out.title.indexOf(' — ');
    out.scene = out.title.slice(i + 3).trim();
    out.title = out.title.slice(0, i).trim();
  }
  const n = normNum(out.n);
  if (!n) { errors.push(`${where}: missing or invalid number "${out.n ?? ''}" (use 00–99)`); return null; }
  if (out.risk !== undefined) out.risk = normRisk(out.risk);
  return { ...out, n };
}

export function parseCards(text: string): ParseResult {
  const t = text.trim().replace(/^```(?:json|csv)?\s*/i, '').replace(/```\s*$/, '').trim();
  const errors: string[] = [];
  const rows: Incoming[] = [];
  if (t.startsWith('[') || t.startsWith('{')) {
    let data: unknown;
    try { data = JSON.parse(t); } catch (e) { return { rows, errors: [`Not valid JSON: ${(e as Error).message}`], format: 'json' }; }
    let list: unknown[] = [];
    if (Array.isArray(data)) list = data;
    else if (data && typeof data === 'object') {
      const o = data as Record<string, unknown>;
      if (Array.isArray(o.cards)) list = o.cards;
      else if (o.tables && typeof o.tables === 'object' && Array.isArray((o.tables as Record<string, unknown>).cards)) list = (o.tables as Record<string, unknown[]>).cards;
      else list = Object.entries(o).map(([k, v]) => (v && typeof v === 'object' ? { n: k, ...(v as object) } : { n: k, title: String(v) }));
    }
    list.forEach((x, i) => {
      if (!x || typeof x !== 'object') { errors.push(`Item ${i + 1}: not an object`); return; }
      const r = fromObject(x as Record<string, unknown>, `Item ${i + 1}`, errors);
      if (r) rows.push(r);
    });
    return { rows: dedupe(rows, errors), errors, format: 'json' };
  }
  const grid = parseCsv(t);
  if (grid.length < 2) return { rows, errors: ['CSV needs a header row and at least one card row'], format: 'csv' };
  const head = grid[0];
  if (!head.some((h) => keyOf(h) === 'n')) errors.push('CSV header needs an "n" (number) column');
  grid.slice(1).forEach((cells, i) => {
    const o: Record<string, string> = {};
    head.forEach((h, j) => { if (cells[j] !== undefined) o[h] = cells[j]; });
    const r = fromObject(o, `Row ${i + 2}`, errors);
    if (r) rows.push(r);
  });
  return { rows: dedupe(rows, errors), errors, format: 'csv' };
}

function dedupe(rows: Incoming[], errors: string[]): Incoming[] {
  const m = new Map<string, Incoming>();
  for (const r of rows) {
    if (m.has(r.n)) errors.push(`${r.n} appears more than once; the last one wins`);
    m.set(r.n, { ...m.get(r.n), ...r });
  }
  return [...m.values()].sort((a, b) => a.n.localeCompare(b.n));
}

export interface Change { n: string; field: CardField; from: string; to: string }

/**
 * patch:   only fields present AND non-empty change (empty CSV cells keep the old value)
 * replace: every editable field is overwritten; missing / empty fields are cleared
 * In both modes a value of "-" clears that field.
 */
export function diffCards(current: Record<string, Card>, rows: Incoming[], mode: 'patch' | 'replace'): Change[] {
  const out: Change[] = [];
  for (const r of rows) {
    const cur = current[r.n];
    if (!cur) continue;
    for (const f of EDITABLE) {
      const v = r[f];
      let to: string;
      if (mode === 'patch') { if (v === undefined || v.trim() === '') continue; to = v.trim(); }
      else to = (v ?? '').trim();
      if (to === '-') to = ''; // a lone dash clears the field in both modes
      if (to !== (cur[f] ?? '')) out.push({ n: r.n, field: f, from: cur[f] ?? '', to });
    }
  }
  return out;
}

export function applyChanges(current: Record<string, Card>, changes: Change[], now: number): Card[] {
  const touched = new Map<string, Card>();
  for (const c of changes) {
    const card = touched.get(c.n) || { ...current[c.n] };
    (card as unknown as Record<string, string>)[c.field] = c.to;
    card.updatedAt = now;
    touched.set(c.n, card);
  }
  return [...touched.values()];
}

/* ---------------- card fixes ---------------- */

const SEP = ' — ';
/** "Billiard balls — coloured balls clacking" → title + scene. */
export function splitPicture(text: string): { title: string; scene: string } {
  const i = text.indexOf(SEP);
  return i > 0 ? { title: text.slice(0, i).trim(), scene: text.slice(i + SEP.length).trim() } : { title: text.trim(), scene: '' };
}

/**
 * Make the backup picture the main one; the old picture becomes the backup, so a second press
 * puts it back. The link, type and emoji belonged to the old picture: going back to the original
 * card restores them, a backup like "Tesla (T-S)" gets a letter link, anything else starts empty.
 */
export function swapBackup(card: Card, def?: Card): Card {
  const next = splitPicture(card.backup);
  const backup = card.title + (card.scene ? SEP + card.scene : '');
  if (def && next.title === def.title) {
    return { ...card, ...next, scene: next.scene || def.scene, backup, link: def.link, type: def.type, emoji: def.emoji, risk: def.risk, watch: def.watch };
  }
  const letters = /\(([A-Z]{1,2})-([A-Z]{1,2})\)/.exec(next.title);
  const why = /\(([^()]+)\)\s*$/.exec(next.title); // "Tetris (1984)": the bracket says why it means this number
  return {
    ...card, ...next, backup, emoji: '', risk: '', watch: '',
    link: letters ? `${letters[1]}-${letters[2]} spells ${card.n}` : why ? why[1].trim() : '',
    type: letters ? 'Letters' : '',
  };
}

/**
 * One-off repairs of stored cards: fill in the emoji for pictures that are still the original
 * one, and undo a picture swap that left "title — scene" in the title with an empty scene.
 */
export function repairCard(card: Card, def: Card | undefined): Card | null {
  let c: Card | null = null;
  if (card.title.includes(SEP) && !card.scene) c = { ...card, ...splitPicture(card.title) };
  const cur = c || card;
  if (cur.emoji === undefined) c = { ...cur, emoji: def && def.title === cur.title ? def.emoji : '' };
  return c;
}

/**
 * A card still exactly as an older built-in list had it (same title and link) gets the current
 * built-in version. A different link means a different picture: its memory has to start again.
 * Cards the player changed themselves never match, so they are left alone.
 */
export function upgradeCard(card: Card, from: { title: string; link: string; emoji?: string }, to: Card): { card: Card; newPicture: boolean } | null {
  if (card.title.trim() !== from.title || (card.link || '').trim() !== from.link) return null;
  const ownEmoji = from.emoji !== undefined && card.emoji && card.emoji !== from.emoji; // the player picked their own: keep it
  return { card: { ...to, emoji: ownEmoji ? card.emoji : to.emoji, notes: card.notes || to.notes, updatedAt: 0 }, newPicture: from.link !== to.link };
}

/* ---------------- full backup ---------------- */

export interface Backup {
  app: 'major-sys';
  schema: number;
  exportedAt: string;
  appVersion?: string;            // the build that wrote it (newer backups)
  settings: unknown;
  meta: unknown;
  prefs?: Record<string, string>; // small screen preferences kept in the browser storage
  tables: Record<string, unknown[]>;
}

/** Read a full-backup file from any version: tolerant of a BOM, stray whitespace or a ```json fence. */
export function parseBackup(text: string): { backup: Backup } | { error: string } {
  const t = text.replace(/^\uFEFF/, '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  let data: unknown;
  try { data = JSON.parse(t); } catch { return { error: 'That file is not a backup (not JSON).' }; }
  if (!validateBackup(data)) {
    return { error: Array.isArray(data) || (data as { cards?: unknown })?.cards ? 'That is a card list, not a full backup. Use Cards → Import for it.' : 'That is not a Major 00–99 backup file.' };
  }
  return { backup: data };
}

export interface RestoreSummary { cards: number; reviews: number; sessions: number; drills: number; daily: number; events: number; exportedAt: string; appVersion: string }

export function backupSummary(b: Backup): RestoreSummary {
  const n = (k: string) => (Array.isArray(b.tables[k]) ? b.tables[k].length : 0);
  return { cards: n('cards'), reviews: n('reviews'), sessions: n('sessions'), drills: n('drills'), daily: n('daily'), events: n('events'), exportedAt: b.exportedAt, appVersion: b.appVersion || 'an older version' };
}

export function validateBackup(x: unknown): x is Backup {
  if (!x || typeof x !== 'object') return false;
  const b = x as Backup;
  return b.app === 'major-sys' && !!b.tables && Array.isArray(b.tables.cards) && Array.isArray(b.tables.reviews);
}

export function isFullCardSet(cards: Card[]): boolean {
  const ns = new Set(cards.map((c) => c.n));
  return NUMS.every((n) => ns.has(n));
}
