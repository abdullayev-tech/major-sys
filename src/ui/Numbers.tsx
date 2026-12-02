/*
 * Numbers tab: Speed Numbers the way the mentor tests it. Rows of 40 digits, read in groups of 4
 * (one journey stop, two pictures). A finger marks the group you are on; every finger move, every
 * peek at a picture (picture hints) and every key you press is saved, so the app can find the pairs
 * you miss, the ones you have to look at and the ones that slow you.
 * Sizes and times are choices, never locks: after a clean sheet the next size is only suggested.
 * The look of hints and of the result was picked by the owner in the Numbers lab (2026-12-02).
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import {
  GROUP, JOURNEY_EXAMPLE, MIN_CHOICES, ROW, ROW_CHOICES, blankAnswer, digitsPerMin, groupTimes, missedPairs, newDigits, nextSize,
  pairStats, pairViews, peekedOften, peekedPairs, scoreSheet, sheetFacts, slowPairs, stopName, wrongPairs,
} from '../core/numbers';
import type { PairView } from '../core/numbers';
import { cardKnow } from '../core/memory';
import { buzz } from '../core/platform';
import { S, logEvent, saveSettings, saveSheet, useStore } from '../core/store';
import type { SheetPrefs, SheetRun } from '../core/types';
import type { RoundRequest } from './roundBus';
import { Chip, Keypad, Toggle, closeSheet, openSheet, pic, press, secs, toast, useArmed, useBack } from './shared';

const clock = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const when = (ts: number) => new Date(ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const isBlank = (c: string | undefined) => !c || c === '_';
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const cardsWord = (n: number) => (n === 1 ? 'this card' : `these ${n} cards`);
const peekWord = (r: SheetRun) => { const n = peekedPairs(r).size; return n ? ` · ${n} peek${n > 1 ? 's' : ''}` : ''; };

/* ---------------- the tab ---------------- */

export function NumbersTab({ play, start }: { play: () => void; start: (r: RoundRequest) => void }) {
  const st = useStore();
  const p = st.settings.sheet;
  const set = (patch: Partial<SheetPrefs>) => saveSettings({ sheet: { ...p, ...patch } });
  const done = st.sheets.filter((r) => r.recallAt > 0 && !r.abandoned);
  const stats = pairStats(st.sheets);
  const missed = missedPairs(stats).slice(0, 10);
  const slow = slowPairs(stats).slice(0, 10);
  const peeked = peekedOften(stats).slice(0, 10);
  const next = nextSize(st.sheets, p.rows);
  const sameSize = done.filter((r) => r.rows === p.rows);
  const best = sameSize.reduce((m, r) => Math.max(m, r.score), 0);
  const bestDpm = done.reduce((m, r) => Math.max(m, r.right >= r.reached * 0.9 ? digitsPerMin(r) : 0), 0);
  const last5 = done.slice(-5);
  const acc = last5.reduce((a, r) => a + r.written, 0) ? Math.round((last5.reduce((a, r) => a + r.right, 0) / last5.reduce((a, r) => a + r.written, 0)) * 100) : null;
  const recent = st.sheets.slice(-10).reverse();

  return (
    <div>
      <h1>Numbers</h1>
      <p class="muted">Speed Numbers, the way your mentor tests it: rows of 40 digits, read 4 at a time (one stop on your journey, two pictures). Memorise as far as you get, then write it back.</p>
      <div class="stack"><i /><i />
        <button class="deckbtn" onClick={play}>
          <span class="tag">Your sheet</span>
          <span class="dk">{p.rows * ROW}</span>
          <span class="dsub">{p.rows} row{p.rows > 1 ? 's' : ''} × 40 digits · {p.mins} min to memorise</span>
          <span class="go">Start</span>
        </button>
      </div>

      {next && (
        <div class="coach"><div><p>Last {p.rows}-row sheet was clean. Ready for {next * ROW} digits?</p><button class="chip" onClick={() => set({ rows: next })}>{next} rows</button></div></div>
      )}

      <p class="lbl">Rows</p>
      <div class="row">{ROW_CHOICES.map((n) => <Chip key={n} on={p.rows === n} onClick={() => set({ rows: n })}>{n} · {n * ROW}</Chip>)}</div>
      <p class="lbl">Time to memorise</p>
      <div class="row">{MIN_CHOICES.map((m) => <Chip key={m} on={p.mins === m} onClick={() => set({ mins: m })}>{m} min</Chip>)}</div>
      <Toggle on={p.hints} onChange={(v) => set({ hints: v })} label="Picture hints" hint="Tap a number above Next to see its picture" />
      <Toggle on={p.stops} onChange={(v) => set({ stops: v })} label="Show my journey stops" hint="The stop's name beside the finger, for while your journey is new" />
      <button class="btn" onClick={() => openSheet(<JourneySheet />)}>My journey · {p.journey.length} stops</button>

      {done.length > 0 ? (
        <>
          <div class="kpis">
            <div class="kpi"><b>{best || '–'}</b><span>Best points, {p.rows} row{p.rows > 1 ? 's' : ''}</span></div>
            <div class="kpi"><b>{bestDpm || '–'}</b><span>Best digits / min (90%+ right)</span></div>
            <div class="kpi"><b>{done.length}</b><span>Sheets written</span></div>
            <div class="kpi"><b>{acc === null ? '–' : `${acc}%`}</b><span>Digits right, last {last5.length}</span></div>
          </div>

          <p class="lbl">Pairs you write wrong</p>
          {missed.length ? (
            <>
              <div class="row">{missed.map((m) => <span class="chip nx-pc" key={m.n}><b>{m.n}</b> {pic(st.cards[m.n])} <small>{m.miss}/{m.seen}</small></span>)}</div>
              <button class="btn" onClick={() => start({ focus: 'list', cards: missed.map((m) => m.n) })}>Drill {cardsWord(missed.length)}</button>
            </>
          ) : <p class="muted small">No pair wrong twice yet.</p>}

          {peeked.length > 0 && (
            <>
              <p class="lbl">Pairs you peek at</p>
              <div class="row">{peeked.map((m) => <span class="chip nx-pc" key={m.n}><b>{m.n}</b> {pic(st.cards[m.n])} <small>{m.peeks}×</small></span>)}</div>
              <button class="btn" onClick={() => start({ focus: 'list', cards: peeked.map((m) => m.n), speed: 'insta' })}>Insta drill {cardsWord(peeked.length)}</button>
            </>
          )}

          <p class="lbl">Pairs that slow you down while memorising</p>
          {slow.length ? (
            <>
              <div class="row">{slow.map((m) => <span class="chip nx-pc" key={m.n}><b>{m.n}</b> {pic(st.cards[m.n])} <small>{secs(m.paceMs!)}</small></span>)}</div>
              <button class="btn" onClick={() => start({ focus: 'list', cards: slow.map((m) => m.n), speed: 'insta' })}>Insta drill {cardsWord(slow.length)}</button>
            </>
          ) : <p class="muted small">Tap Next as you place each stop: after a few sheets the slow pictures show up here.</p>}

          <p class="lbl">Recent sheets</p>
          <div class="list">
            {recent.map((r) => (
              <button class="item" key={r.id} onClick={() => openSheet(<div><h2>{when(r.startedAt)}</h2><SheetResult run={r} start={start} /></div>)}>
                <span class="num lv-new">{r.rows * ROW}</span>
                <span class="grow"><strong>{r.abandoned ? (r.recallAt ? 'Stopped while writing' : 'Stopped while memorising') : `${r.score} points · ${r.right}/${r.reached} right`}</strong><p>{when(r.startedAt)} · {clock(r.memMs)} · {digitsPerMin(r)} digits/min{peekWord(r)}</p></span>
              </button>
            ))}
          </div>
        </>
      ) : (
        <div class="ins" style={{ marginTop: '18px' }}>
          <b>How to read a sheet</b>
          <p>Each group of 4 is one stop on your journey with two pictures on it: 78 92 is the Zebra and the Owl at your door. Tap Next as you place each stop. The app times every stop and later shows which pictures slow you down and which ones you write wrong.</p>
        </div>
      )}
    </div>
  );
}

function JourneySheet() {
  const [text, setText] = useState(S.settings.sheet.journey.join('\n'));
  const count = text.split('\n').filter((x) => x.trim()).length;
  const save = async () => {
    const journey = text.split('\n').map((x) => x.trim()).filter(Boolean);
    await saveSettings({ sheet: { ...S.settings.sheet, journey: journey.length ? journey : JOURNEY_EXAMPLE } });
    logEvent('journey_edit', { stops: journey.length });
    closeSheet();
    toast('Journey saved');
  };
  return (
    <div>
      <h2>My journey</h2>
      <p class="muted">One stop per line, in walking order. Walk it forwards and backwards in your head before you use it. A full sheet needs 100 stops; a shorter journey starts again from its first stop.</p>
      <textarea class="paste" rows={12} value={text} onInput={(e) => setText((e.target as HTMLTextAreaElement).value)} aria-label="Journey stops, one per line" />
      <p class="muted small">{count} stops</p>
      <button class="btn solid" onClick={save}>Save</button>
      <button class="btn" onClick={() => setText(JOURNEY_EXAMPLE.join('\n'))}>Put the example back</button>
    </div>
  );
}

/* ---------------- one sheet ---------------- */

type Phase = 'mem' | 'recall' | 'result';

function freshRun(p: SheetPrefs): SheetRun {
  const digits = newDigits(p.rows * ROW);
  const now = Date.now();
  return {
    id: `n${now.toString(36)}${Math.random().toString(36).slice(2, 5)}`, startedAt: now, recallAt: 0, endedAt: 0,
    rows: p.rows, limitMs: p.mins * 60_000, digits, stops: p.stops, journey: p.stops ? p.journey.slice() : [],
    memMs: 0, timeUp: false, reached: GROUP, answer: blankAnswer(digits.length), recallMs: 0,
    score: 0, right: 0, written: 0, rowPts: [], rowErr: [], wrong: [], memLog: [[0, 0]], recallLog: [], abandoned: false,
    hints: p.hints, peekLog: [],
  };
}

/** Time left while memorising; its own component so the sheet doesn't redraw every tick. */
function MemClock({ run, onEnd }: { run: SheetRun; onEnd: () => void }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const i = setInterval(() => { if (Date.now() - run.startedAt >= run.limitMs) onEnd(); else tick((x) => x + 1); }, 250);
    return () => clearInterval(i);
  }, []);
  const used = Date.now() - run.startedAt;
  const left = run.limitMs - used;
  return (
    <>
      <div class="prog"><b style={{ width: `${Math.min(100, (used / run.limitMs) * 100)}%` }} /></div>
      <span class={`cnt nx-clock${left < 30_000 ? ' warn' : ''}`}>{clock(left)}</span>
    </>
  );
}
function Elapsed({ from }: { from: number }) {
  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(i); }, []);
  return <span class="cnt nx-clock">{clock(Date.now() - from)}</span>;
}

export function SheetSession({ onExit, onAgain, start }: { onExit: () => void; onAgain: () => void; start: (r: RoundRequest) => void }) {
  const st = useStore();
  const runRef = useRef<SheetRun | null>(null);
  if (!runRef.current) runRef.current = freshRun(st.settings.sheet);
  const r = runRef.current;
  const N = r.digits.length;
  const groups = N / GROUP;
  const [phase, setPhase] = useState<Phase>('mem');
  const [g, setG] = useState(0);
  const [cur, setCur] = useState(0);
  const [, redraw] = useState(0);
  const gRef = useRef(0);
  const curRef = useRef(0);
  const ans = useRef<string[]>(r.answer.split(''));
  const saveT = useRef(0);
  const scroller = useRef<HTMLDivElement>(null);
  const shown = useRef<Set<number>>(new Set()); // pairs whose picture is showing now (picture hints)
  // pairs you know well: a strong card (score 80+) that recent sheets haven't shown you missing or peeking at
  const strong = useRef<Set<string> | null>(null);
  const knowsWell = (n: string) => {
    if (!strong.current) {
      const now = Date.now();
      const recent = pairStats(S.sheets.filter((x) => x.id !== r.id), now - 14 * 86_400_000);
      strong.current = new Set(Object.keys(S.cards).filter((c) => {
        const k = cardKnow(c, S.facets, now, S.meta.k);
        const sh = recent[c];
        return (k.score ?? 0) >= 80 && !(sh && (sh.miss > 0 || sh.peeks > 0));
      }));
    }
    return strong.current.has(n);
  };
  const justPeeked = useRef(-1);
  const armed = useArmed(phase);

  const persist = (now = false) => {
    clearTimeout(saveT.current);
    if (now) saveSheet(r);
    else saveT.current = window.setTimeout(() => saveSheet(r), 1200);
  };

  // stop: keep everything logged so far as an unfinished sheet
  const abandon = () => {
    if (r.endedAt) return;
    const now = Date.now();
    if (!r.recallAt) { r.memMs = Math.min(now - r.startedAt, r.limitMs); r.memLog.push([now - r.startedAt, -1]); }
    else r.recallMs = now - r.recallAt;
    r.answer = ans.current.join('');
    r.endedAt = now;
    r.abandoned = true;
    clearTimeout(saveT.current);
    saveSheet(r, true);
    logEvent('sheet_stop', { id: r.id, during: r.recallAt ? 'writing' : 'memorising', reached: r.reached, written: ans.current.filter((c) => !isBlank(c)).length });
  };

  useEffect(() => {
    saveSheet(r);
    logEvent('sheet_start', { id: r.id, rows: r.rows, mins: r.limitMs / 60_000, stops: r.stops, hints: !!r.hints });
    const hide = () => { if (document.hidden) { persist(true); logEvent('sheet_hidden', { id: r.id, during: r.recallAt ? 'writing' : 'memorising' }); } };
    document.addEventListener('visibilitychange', hide);
    return () => { document.removeEventListener('visibilitychange', hide); abandon(); };
  }, []);

  // keep the finger / the cursor on screen
  useEffect(() => { scroller.current?.querySelector('.on, .cur')?.scrollIntoView({ block: 'nearest' }); }, [g, cur, phase]);

  const move = (to: number) => {
    if (r.recallAt) return;
    to = Math.max(0, Math.min(groups - 1, to));
    if (to === gRef.current) return;
    gRef.current = to;
    r.memLog.push([Date.now() - r.startedAt, to]);
    r.reached = Math.max(r.reached, (to + 1) * GROUP);
    justPeeked.current = -1;
    setG(to);
    persist();
  };

  // picture hints: show or hide one pair's picture; every tap is kept
  const peekLog = (pi: number, v: number) => (r.peekLog ??= []).push([Date.now() - r.startedAt, pi, v]);
  const toggleShown = (pi: number) => {
    if (r.recallAt) return;
    const on = !shown.current.has(pi);
    if (on) shown.current.add(pi); else shown.current.delete(pi);
    peekLog(pi, on ? 1 : 0);
    justPeeked.current = pi;
    persist();
    redraw((x) => x + 1);
  };
  // A number you know well is probably a slip of the thumb: ask before showing its picture.
  const peek = (pi: number) => {
    if (r.recallAt) return;
    const n = r.digits.slice(pi * 2, pi * 2 + 2);
    if (shown.current.has(pi) || !knowsWell(n)) { toggleShown(pi); return; }
    peekLog(pi, 2);
    persist();
    openSheet(
      <div>
        <h2>Show {n}?</h2>
        <p class="muted">You know {n} well. If you tapped it by mistake, cancel and its picture stays hidden.</p>
        <button class="btn solid" onClick={() => { closeSheet(); peekLog(pi, 3); persist(); }}>Cancel</button>
        <button class="btn" onClick={() => { closeSheet(); toggleShown(pi); }}>Show the picture</button>
      </div>,
    );
  };

  const toRecall = (timeUp: boolean) => {
    if (r.recallAt) return;
    closeSheet(); // a "Show 47?" question left open when the clock ends
    const now = Date.now();
    r.memMs = Math.min(now - r.startedAt, r.limitMs);
    r.memLog.push([now - r.startedAt, -1]);
    r.timeUp = timeUp;
    r.recallAt = now;
    persist(true);
    logEvent('sheet_recall', { id: r.id, memMs: r.memMs, reached: r.reached, timeUp });
    if (timeUp) { buzz('warn'); toast("Time's up. Write what you remember", 3000); }
    setPhase('recall');
  };

  const logKey = (c: number, k: string) => { r.recallLog.push([Date.now() - r.recallAt, c, k]); r.answer = ans.current.join(''); persist(); };
  const goCell = (c: number) => { curRef.current = c; setCur(c); redraw((x) => x + 1); };
  const digit = (d: string) => { const c = curRef.current; ans.current[c] = d; logKey(c, d); goCell(Math.min(N - 1, c + 1)); };
  const back = () => {
    let c = curRef.current;
    if (isBlank(ans.current[c]) && c > 0) c--;
    ans.current[c] = '_';
    logKey(c, 'x');
    goCell(c);
  };
  const skip = () => { const c = curRef.current; logKey(c, 's'); goCell(Math.min(N - 1, c + 1)); };
  const tapCell = (c: number) => { if (c === curRef.current) return; logKey(c, 'c'); goCell(c); };

  const finish = () => {
    if (!armed() || r.endedAt) return;
    const now = Date.now();
    r.answer = ans.current.join('');
    r.recallMs = now - r.recallAt;
    const sc = scoreSheet(r.digits, r.answer);
    Object.assign(r, { score: sc.score, right: sc.right, written: sc.written, rowPts: sc.rows.map((x) => x.pts), rowErr: sc.rows.map((x) => x.err), wrong: wrongPairs(r.digits, r.answer), endedAt: now, abandoned: false });
    clearTimeout(saveT.current);
    saveSheet(r, true);
    logEvent('sheet_finish', { id: r.id, score: r.score, right: r.right, written: r.written, reached: r.reached, memMs: r.memMs, recallMs: r.recallMs, peeks: peekedPairs(r).size });
    buzz(r.written && r.right === r.written ? 'ok' : 'warn');
    setPhase('result');
  };

  const askStop = () => openSheet(
    <div>
      <h2>Stop this sheet?</h2>
      <p class="muted">What you did so far is kept as an unfinished sheet.</p>
      <button class="btn danger" onClick={() => { closeSheet(); abandon(); onExit(); }}>Stop</button>
      <button class="btn" onClick={closeSheet}>Keep going</button>
    </div>,
  );
  useBack(() => { if (phase === 'result') onExit(); else askStop(); return true; });

  if (phase === 'result') {
    return (
      <div class="nx-run">
        <div class="bar"><button class="x" onClick={onExit} aria-label="Close">×</button><b class="nx-title">Your sheet</b></div>
        <div class="nx-scroll"><SheetResult run={r} start={start} /></div>
        <div class="dock duo"><button class="btn" onClick={onExit}>Done</button><button class="btn solid" onClick={onAgain}>New sheet</button></div>
      </div>
    );
  }

  const rows = range(r.rows);
  if (phase === 'mem') {
    return (
      <div class="nx-run">
        <div class="bar">
          <button class="x" onClick={askStop} aria-label="Stop">×</button>
          <MemClock run={r} onEnd={() => toRecall(true)} />
          <button class="btn danger nx-top" onClick={() => toRecall(false)}>Recall</button>
        </div>
        <div class="nx-scroll" ref={scroller}>
          {rows.map((ri) => (
            <div class="nx-row" key={ri}>
              <div class="nx-rl">Row {ri + 1}</div>
              <div class="nx-ln">
                {range(ROW / GROUP).map((j) => {
                  const gi = ri * (ROW / GROUP) + j;
                  return <button key={gi} class={`nx-g${gi === g ? ' on' : gi < g ? ' done' : ''}`} onClick={() => move(gi)}>{r.digits.slice(gi * GROUP, gi * GROUP + GROUP)}</button>;
                })}
              </div>
            </div>
          ))}
        </div>
        <div class="dock">
          {r.stops && <div class="nx-stop">📍 <b>{stopName(r.journey, g)}</b><span>stop {g + 1} · row {Math.floor(g / (ROW / GROUP)) + 1}</span></div>}
          {r.hints && (
            <div class="nx-peeks">
              {[0, 1].map((k) => {
                const pi = g * 2 + k;
                const n = r.digits.slice(pi * 2, pi * 2 + 2);
                const c = st.cards[n];
                const open = shown.current.has(pi);
                return (
                  <button key={pi} class={`nx-pk${open ? ' open' : ''}${justPeeked.current === pi ? ' anim' : ''}`} aria-pressed={open}
                    aria-label={open ? `${n}: ${c?.title || ''}` : `Show the picture for ${n}`} {...press(() => peek(pi))}>
                    {open
                      ? <>{c?.emoji && <span class="pe" aria-hidden="true">{c.emoji}</span>}<span class="pm">{c?.title || n}</span></>
                      : <span class="pn">{n}</span>}
                  </button>
                );
              })}
            </div>
          )}
          <div class="nx-nav">
            <button class="btn" aria-label="Back one stop" disabled={g === 0} {...press(() => move(gRef.current - 1))}>◀</button>
            <button class="btn solid" disabled={g === groups - 1} {...press(() => move(gRef.current + 1))}>Next ▶</button>
          </div>
        </div>
      </div>
    );
  }

  // writing it back
  return (
    <div class="nx-run">
      <div class="bar">
        <button class="x" onClick={askStop} aria-label="Stop">×</button>
        <b class="nx-title">Write it back</b>
        <Elapsed from={r.recallAt} />
        <button class="btn solid nx-top" onClick={finish}>Finish</button>
      </div>
      <div class="nx-scroll" ref={scroller}>
        {rows.map((ri) => (
          <div class="nx-row" key={ri}>
            <div class="nx-rl">Row {ri + 1}</div>
            <div class="nx-ln">
              {range(ROW / GROUP).map((j) => {
                const gi = ri * (ROW / GROUP) + j;
                return (
                  <span class="nx-cg" key={gi}>
                    {range(GROUP).map((k) => {
                      const c = gi * GROUP + k;
                      const v = ans.current[c];
                      return <button key={c} class={`nx-c${c === cur ? ' cur' : ''}`} onClick={() => tapCell(c)} aria-label={`Digit ${c + 1}`}>{isBlank(v) ? '' : v}</button>;
                    })}
                  </span>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <div class="dock">
        <Keypad onDigit={digit} onBack={back} extra={{ label: <span class="dkn">→<small>Skip</small></span>, aria: 'Skip this digit', onPress: skip }} />
      </div>
    </div>
  );
}

/* ---------------- the result (after a sheet, and from the list) ---------------- */

const STATE_LABEL: Record<PairView['k'], string> = { ok: 'Right', peek: 'Right', bad: 'Wrong', empty: 'Empty', not: 'Not reached' };
const isPair = (x: string) => /^\d\d$/.test(x);
const shownGot = (v: PairView) => v.got.replace(/_/g, '·');

/** One stop on the result: the two pairs as written, and (answers on) the right pair under a wrong one. */
function StopTile({ a, b, sel, answers, onPick, label }: { a: PairView; b: PairView; sel: boolean; answers: boolean; onPick: () => void; label: string }) {
  const wrong = (v: PairView) => v.k === 'bad' || v.k === 'empty';
  const cell = (v: PairView) => <span class={`c ${v.k}`}>{v.k === 'not' ? v.want : v.k === 'empty' ? '' : shownGot(v)}</span>;
  return (
    <button class={`nx-st${sel ? ' sel' : ''}`} onClick={onPick} aria-label={label} aria-pressed={sel}>
      <span class="sp">{cell(a)}{cell(b)}</span>
      {answers && (wrong(a) || wrong(b)) && (
        <span class="sp fx">{[a, b].map((v) => <span key={v.i}>{wrong(v) ? v.want : ''}</span>)}</span>
      )}
    </button>
  );
}

export function SheetResult({ run: r, start }: { run: SheetRun; start: (x: RoundRequest) => void }) {
  const st = useStore();
  const sc = scoreSheet(r.digits, r.answer);
  const views = pairViews(r);
  const facts = sheetFacts(r, views);
  const gt = groupTimes(r.memLog, r.digits.length / GROUP);
  const peeks = peekedPairs(r).size;
  const name = (n: string) => st.cards[n]?.title || n;
  const stopLabel = (g: number) => (r.stops && r.journey.length ? stopName(r.journey, g) : `Stop ${g + 1}`);
  const problem = (g: number) => [views[2 * g], views[2 * g + 1]].some((v) => v && v.k !== 'ok' && v.k !== 'not');
  const groups = r.digits.length / GROUP;
  const [sel, setSel] = useState(() => { for (let g = 0; g < groups; g++) if (problem(g)) return g; return 0; });
  const [answers, setAnswers] = useState(false);
  const pics = r.reached / 2;
  const shownRows = Math.min(r.rows, Math.max(1, Math.ceil(Math.max(r.reached, views.filter((v) => v.k !== 'not').length * 2) / ROW)));

  // the stop you tapped
  const pv = [views[2 * sel], views[2 * sel + 1]];
  const bad = pv.filter((v) => v.k === 'bad' || v.k === 'empty');
  const selMs = sel < r.reached / GROUP && sel !== gt.last && gt.moves >= 2 ? gt.first[sel] : 0;
  let note = 'Clean stop.';
  if (pv.every((v) => v.k === 'not')) note = 'Not reached this time.';
  else if (pv.every((v) => v.k === 'empty')) note = 'Both pictures lost: the place did not hold them.';
  else if (bad.length) note = bad.length > 1 ? 'Both pictures slipped here.' : 'One picture slipped here.';
  else if (pv.some((v) => v.peeked)) note = 'A peek helped here.';
  const stopDrill = [...new Set(bad.flatMap((v) => (v.k === 'bad' && isPair(v.got) && st.cards[v.got] ? [v.want, v.got] : [v.want])))];

  // coach: what cost points and what to do about it, most useful first
  const coach: { b: string; t: string }[] = [];
  if (facts.rowsHalved.length) {
    const cost = facts.rowsHalved.reduce((a, ri) => a + (sc.rows[ri].upto - sc.rows[ri].pts), 0);
    const rows = facts.rowsHalved.map((x) => x + 1).join(', ');
    coach.push({ b: `One slip halved row ${rows}.`, t: `That cost ${cost} points. Clean, a row is worth 40.` });
  }
  const pw = facts.peekWrong[0];
  if (pw) coach.push({ b: `${pw.want} → ${pw.k === 'empty' ? 'empty' : shownGot(pw)}.`, t: `You peeked at ${name(pw.want)} and still lost it. ${pw.k === 'bad' && isPair(pw.got) ? `Drill it next to ${pw.got}.` : 'Drill it until it comes without looking.'}` });
  const sw = facts.swaps[0];
  if (sw) coach.push({ b: `${sw.want} → ${sw.got}.`, t: `Swapped: right digits, wrong order. ${name(sw.want)} and ${name(sw.got)}: give each its own sound or motion.` });
  const mx = facts.mixes[0];
  if (mx) coach.push({ b: `${mx.want} → ${shownGot(mx)}.`, t: isPair(mx.got) && st.cards[mx.got] ? `${name(mx.want)} came back as ${name(mx.got)}. Drill them side by side.` : `${name(mx.want)} only half came back. Drill it.` });
  const ls = facts.lostStops[0];
  if (ls !== undefined) {
    const a = r.digits.slice(ls * 4, ls * 4 + 2), b = r.digits.slice(ls * 4 + 2, ls * 4 + 4);
    coach.push({ b: `${stopLabel(ls)} came back empty.`, t: `Make ${name(a)} and ${name(b)} touch the place, so it holds them.` });
  }
  if (facts.peekRight.length) {
    const ns = facts.peekRight.map((v) => v.want).join(', ');
    coach.push({ b: `${facts.peekRight.length} peek${facts.peekRight.length > 1 ? 's' : ''} paid off.`, t: `${ns} came back right after a peek. Insta drill ${facts.peekRight.length > 1 ? 'them' : 'it'} so you won't need to look.` });
  }
  if (facts.slowest) coach.push({ b: `Slowest stop: ${r.digits.slice(facts.slowest.g * 4, facts.slowest.g * 4 + 4)}.`, t: `${secs(facts.slowest.ms)} there; your usual stop takes ${secs(facts.stopMs)}.` });
  if (!coach.length && sc.written) coach.push({ b: 'Clean sheet.', t: sc.written >= r.digits.length ? 'Every digit right. Try the next size when you are ready.' : 'Everything you wrote is right. Next time, go a little further.' });

  const drill = [...new Set(views.filter((v) => v.k === 'bad' || v.k === 'empty').flatMap((v) => (v.k === 'bad' && isPair(v.got) && st.cards[v.got] ? [v.want, v.got] : [v.want])))];
  const insta = [...new Set(facts.peekRight.map((v) => v.want))].filter((n) => !drill.includes(n));

  return (
    <div class="nx-result">
      <div class="kpis nx-3">
        <div class="kpi"><b class="nx-pts">{sc.score}</b><span>{r.abandoned ? 'points, stopped early' : 'points'}</span></div>
        <div class="kpi"><b>{sc.right}/{r.reached}</b><span>digits right</span></div>
        {r.hints
          ? <div class="kpi"><b class="nx-pkn">{peeks}</b><span>peek{peeks === 1 ? '' : 's'}</span></div>
          : <div class="kpi"><b>{digitsPerMin(r) || '–'}</b><span>digits / min</span></div>}
      </div>
      <p class="muted small nx-sub">Memorised {clock(r.memMs)}{r.timeUp ? ', time up' : ''} · {pics ? (r.memMs / 1000 / pics).toFixed(1) : '–'} s per picture · {digitsPerMin(r) || '–'} digits/min</p>

      <div class="nx-jh">
        <p class="lbl">Your journey · tap a stop</p>
        <button class={`nx-ib${answers ? ' on' : ''}`} aria-pressed={answers} aria-label="Show the right answers" onClick={() => setAnswers(!answers)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 6.5l1.8 1.8L8.5 5M3.5 13.5l1.8 1.8 3.2-3.3M12 7h9M12 14h9M12 20h9" /></svg>
        </button>
      </div>
      {range(shownRows).map((ri) => (
        <div class="nx-row" key={ri}>
          <div class="nx-rl">Row {ri + 1}</div>
          <div class="nx-sg">
            {range(ROW / GROUP).map((j) => {
              const g = ri * (ROW / GROUP) + j;
              return <StopTile key={g} a={views[2 * g]} b={views[2 * g + 1]} sel={g === sel} answers={answers} onPick={() => setSel(g)} label={`${stopLabel(g)}${r.stops ? `, stop ${g + 1}` : ''}`} />;
            })}
          </div>
        </div>
      ))}
      <div class="nx-legend">
        <span><i class="c ok" />right</span>
        <span><i class="c peek" />right after a peek</span>
        <span><i class="c bad" />wrong</span>
        <span><i class="c empty" />empty</span>
        <span><i class="c not" />not reached</span>
      </div>

      <div class="nx-det">
        <div class="hd"><b>{r.stops && r.journey.length ? `Stop ${sel + 1} · ${stopName(r.journey, sel)}` : `Stop ${sel + 1}`}</b>{selMs > 0 && <span>{secs(selMs)} here{facts.slowest?.g === sel ? ' · slowest' : ''}</span>}</div>
        <p class="nx-note">{note}</p>
        {pv.map((v) => {
          let sub = 'Written right';
          if (v.k === 'peek') sub = 'Peeked while memorising, then right';
          if (v.k === 'bad') sub = `You wrote ${shownGot(v)}${isPair(v.got) && st.cards[v.got] ? ` ${pic(st.cards[v.got])}` : ''}${v.peeked ? ' · after a peek' : ''}`;
          if (v.k === 'empty') sub = v.peeked ? 'Nothing written · after a peek' : 'Nothing written';
          if (v.k === 'not') sub = 'Memorising stopped before this stop';
          const tag = v.k === 'bad' && v.swap ? 'Swapped' : v.k === 'bad' ? 'Mixed up' : STATE_LABEL[v.k];
          const c = st.cards[v.want];
          return (
            <div class="dp" key={v.i}>
              <span class="n">{v.want}</span>
              <span class="e" aria-hidden="true">{c?.emoji || ''}</span>
              <span class="t"><b>{c?.title || ''}</b><small>{sub}</small></span>
              <span class={`tg ${v.k}`}>{tag}</span>
            </div>
          );
        })}
        {stopDrill.length > 0 && <button class="btn solid" onClick={() => start({ focus: 'list', cards: stopDrill })}>Drill {stopDrill.join(' + ')}</button>}
      </div>

      {sc.rows.length > 0 && (
        <>
          <p class="lbl">Rows</p>
          <div class="nx-rows">
            {sc.rows.map((x) => (
              <div class="kpi" key={x.r}>
                <b>Row {x.r + 1} · <span class={x.pts === 0 ? 'z' : x.err ? 'h' : 'g'}>{x.pts}</span></b>
                <span>{x.err === 0 ? (x.upto < ROW ? `${x.upto} written, all right` : 'clean') : x.err === 1 ? '1 mistake halved it' : `${x.err} mistakes made it 0`}</span>
              </div>
            ))}
          </div>
        </>
      )}

      {coach.length > 0 && (
        <>
          <p class="lbl">Coach</p>
          <div class="nx-co">
            {coach.slice(0, 4).map((x, i) => <div key={i}><i>{i + 1}</i><span><b>{x.b}</b> {x.t}</span></div>)}
          </div>
        </>
      )}
      {drill.length > 0 && <button class="btn solid" onClick={() => start({ focus: 'list', cards: drill })}>Drill {cardsWord(drill.length)}</button>}
      {insta.length > 0 && <button class="btn" onClick={() => start({ focus: 'list', cards: insta, speed: 'insta' })}>Insta drill the {insta.length === 1 ? 'one' : insta.length} you peeked</button>}
    </div>
  );
}
