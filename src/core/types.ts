/* Shared types. Every interface that is stored is also an exportable table. */

export type Dir = 'n2i' | 'i2n';          // Number → Picture  |  Picture → Number
export type DirSetting = Dir | 'mix';
export type Speed = 'insta' | 'slow';     // 2–3 s reflex  |  unlimited thinking
export type Input = 'flip' | 'keypad' | 'choice';
export type Rating = 1 | 2 | 3 | 4;       // Again | Hard | Good | Easy
export type Focus = 'smart' | 'weak' | 'known' | 'new' | 'range' | 'confusions' | 'list' | 'daily' | 'dailydeck';
export type Mode = 'round' | 'endless' | 'sprint';

/** Card content: what the user edits and imports. */
export interface Card {
  n: string;        // "00".."99"
  title: string;    // the picture, short ("Octopus")
  emoji: string;    // one emoji that shows the picture at a glance ("🐙"), may be ''
  scene: string;    // the action ("grabbing with all eight arms")
  link: string;     // why this picture means this number
  type: string;     // Shape | Letters | Number fact | Country code | ...
  risk: string;     // '' | 'Medium' | 'High'  (how easily it gets confused)
  watch: string;    // confusion warning
  backup: string;   // a backup picture if this one fails
  notes: string;    // free notes
  updatedAt: number;
}

/** Memory state of one direction of one card. */
export interface Facet {
  id: string;       // "07:n2i"
  n: string;
  dir: Dir;
  reps: number;     // reviews in this direction
  lapses: number;   // times forgotten after having been learned
  s: number;        // FSRS stability in days (0 = never seen)
  d: number;        // FSRS difficulty 1..10
  last: number;     // ms of last review
  due: number;      // ms when recall probability drops to the target
  ok: number;       // correct answers
  ng: number;       // wrong / timed-out answers
  latEwma: number;  // smoothed ln(recall time / fast threshold)
  latN: number;     // timing samples behind latEwma
  lastMs: number;   // last recall time
  instaN: number;   // insta attempts
  instaOk: number;  // insta successes
  recent: number[]; // last 12 effective ratings, oldest first
  easyMiss: number; // times an "Easy" was followed by a miss at the next review
  easyN: number;    // times "Easy" had a following review (calibration denominator)
  lastRaw: number;  // last rating the user pressed (0 = none)
  conf: Record<string, number>; // wrong number answered → count
}

/** One answered card. The main analysis table. */
export interface Review {
  id?: number;
  ts: number;             // when the answer was committed
  session: string;
  n: string;
  dir: Dir;
  speed: Speed;
  input: Input;
  pos: number;            // 1-based position in the round
  repeat: number;         // 0 first time this round, 1+ = came back after a miss
  shownAt: number;
  actAt: number;          // first action: tap to reveal / first digit / choice
  ratedAt: number;        // tap on the hardness button (or answer for i2n)
  recallMs: number;       // shownAt → actAt
  decideMs: number;       // actAt → ratedAt
  limitMs: number;        // insta time limit (0 in slow mode)
  timedOut: boolean;
  answer: string;         // typed / chosen number (i2n), '' for flip
  correct: boolean;
  raw: number;            // button the user pressed (1-4), 0 if automatic
  rating: Rating;         // what the memory model received
  reason: string;         // why rating differs from raw, e.g. 'easy-but-slow'
  elapsedDays: number;    // since previous review of this facet, -1 if first
  rBefore: number;        // predicted recall probability before answering (-1 new)
  sBefore: number;
  dBefore: number;
  sAfter: number;
  dAfter: number;
  ivDays: number;         // next interval
  dueAfter: number;
  k: number;              // personal memory factor in use
  hour: number;           // local hour 0-23
  weekday: number;        // 0 = Sunday
}

export interface Session {
  id: string;
  startedAt: number;
  endedAt: number;        // 0 while running / if the app was closed mid-round
  focus: Focus;
  speed: Speed;
  dir: DirSetting;
  planned: number;
  answered: number;
  firstTry: number;       // cards answered on first try
  firstOk: number;        // ...of which correct
  abandoned: boolean;
  mode?: Mode;            // round | endless | sprint (older rows: round)
  correct?: number;       // all correct answers (sprint score)
}

/** One "real number" drill: memorise a long number, then type it back. */
export interface Drill {
  id?: number;
  ts: number;
  digits: string;         // the number shown
  length: number;
  studyMs: number;        // shown → "memorised"
  recallMs: number;       // recall screen → submitted
  answer: string;         // what was typed
  pairsOk: number;
  pairs: number;
  failed: string[];       // pairs typed wrong
  peeks: number;          // times the pictures were revealed while studying
  learnedOnly: boolean;
  daily?: string;         // day of the Daily 3 whose number this was ("today's number"), else absent
}

/** The Daily 3: three cards picked for one day, learned deeply on top of normal practice. */
export interface DailyPick {
  day: string;            // local date "2026-11-30"
  cards: string[];        // the three numbers
  why: string[];          // why each was suggested ('picked by hand' when chosen)
  pickedAt: number;
  scoreBefore: (number | null)[]; // strength of each when picked (null = not seen yet)
  story: string;          // the player's story linking the three pictures
}

/**
 * One Speed Numbers sheet, the mentor's format: rows of 40 digits, memorise as far as you get in
 * the time, then write them back. Every action is kept (finger moves while memorising, every key
 * while writing), so slow and missed pairs can be found later.
 */
export interface SheetRun {
  id: string;
  startedAt: number;      // memorising started
  recallAt: number;       // writing started (0 = never got there)
  endedAt: number;        // finished or stopped (0 = still running)
  rows: number;           // rows of 40 on the sheet
  limitMs: number;        // memorising time allowed
  digits: string;         // the sheet, row after row
  stops: boolean;         // journey stop names shown beside the finger
  journey: string[];      // stop names in use (empty when hidden)
  memMs: number;          // time spent memorising
  timeUp: boolean;        // the clock ended memorising, not the Recall button
  reached: number;        // digits the finger got to
  answer: string;         // what was written, '_' = blank
  recallMs: number;       // time spent writing
  score: number;          // competition points: clean row 40, one mistake 20, more 0; the last row counts what was written
  right: number;          // digits right
  written: number;        // digits written
  rowPts: number[];
  rowErr: number[];
  wrong: string[];        // pairs written wrong: "78>79", "78>__" = left blank
  memLog: [number, number][];            // finger moves [ms since start, group of 4]; group -1 = memorising ended
  recallLog: [number, number, string][]; // [ms since writing started, cell, key]: digit, 'x' delete, 's' skip, 'c' moved there
  abandoned: boolean;     // stopped before finishing
  hints?: boolean;        // picture hints were on: the stop's two numbers above Next, tap one to see its picture
  peekLog?: [number, number, number][];  // [ms since start, pair (0 = digits 1-2), 1 shown | 0 hidden again | 2 asked first (you know it well) | 3 cancelled]
}

export interface SheetPrefs {
  rows: number;           // 1 | 2 | 5 | 10
  mins: number;           // memorising minutes
  stops: boolean;         // show the journey stop beside the finger
  journey: string[];      // the player's journey, one stop per line
  hints: boolean;         // picture hints while memorising (a peek is always saved)
}

export interface AppEvent {
  id?: number;
  ts: number;
  type: string;           // app_open, app_resume, app_pause, notif_open, card_edit, import, ...
  data: string;           // JSON
}

export interface Reminders {
  enabled: boolean;
  times: string[];        // "HH:MM"
  onlyWhenDue: boolean;
  wave: boolean;          // extra ping when many cards come due between reminders
  waveSize: number;
  quietFrom: string;      // "22:30"
  quietTo: string;        // "08:00"
}

export interface Settings {
  speed: Speed;
  dir: DirSetting;
  i2nInput: 'keypad' | 'choice';
  roundSize: number;
  newShare: number;       // share of a smart round's free room given to new cards (0..1)
  newOrder: 'seq' | 'random';
  rangeFrom: number;      // new cards are introduced from this range
  rangeTo: number;
  instaMs: number;        // insta limit for Number → Picture
  readMs: number;         // extra time for reading in Picture → Number
  retention: number;      // target recall probability (FSRS desired retention)
  maxIvDays: number;
  letters: string[];      // digit → letter, index = digit
  theme: 'system' | 'light' | 'dark';
  haptics: boolean;
  reminders: Reminders;
  sheet: SheetPrefs;      // Numbers tab (Speed Numbers sheet)
}

export interface Meta {
  k: number;              // personal memory factor (fitted)
  kN: number;             // reviews behind it
  kFitAt: number;
  installedAt: number;
  lastBackupAt: number;
  schema: number;
  cardsV?: number;        // built-in card list version this phone's cards were upgraded to (see card-upgrades.json)
}

export const DIRS: Dir[] = ['n2i', 'i2n'];
export const NUMS: string[] = Array.from({ length: 100 }, (_, i) => String(i).padStart(2, '0'));
export const DAY = 86_400_000;
