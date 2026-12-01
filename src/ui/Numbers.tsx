/*
 * Numbers tab: Speed Numbers the way the mentor tests it. Rows of 40 digits, read in groups of 4
 * (one journey stop, two pictures). A finger marks the group you are on; every finger move and
 * every key you press is saved, so the app can find the pairs you miss and the ones that slow you.
 * Sizes and times are choices, never locks: after a clean sheet the next size is only suggested.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import {
  GROUP, JOURNEY_EXAMPLE, MIN_CHOICES, ROW, ROW_CHOICES, blankAnswer, digitsPerMin, groupTimes, missedPairs, newDigits, nextSize,
  pairStats, scoreSheet, slowPairs, stopName, writtenUpTo, wrongPairs,
} from '../core/numbers';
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

/* ---------------- the tab ---------------- */

export function NumbersTab({ play, start }: { play: () => void; start: (r: RoundRequest) => void }) {
  const st = useStore();
  const p = st.settings.sheet;
  const set = (patch: Partial<SheetPrefs>) => saveSettings({ sheet: { ...p, ...patch } });
  const done = st.sheets.filter((r) => r.recallAt > 0 && !r.abandoned);
  const stats = pairStats(st.sheets);
  const missed = missedPairs(stats).slice(0, 10);
  const slow = slowPairs(stats).slice(0, 10);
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
                <span class="grow"><strong>{r.abandoned ? (r.recallAt ? 'Stopped while writing' : 'Stopped while memorising') : `${r.score} points · ${r.right}/${r.reached} right`}</strong><p>{when(r.startedAt)} · {clock(r.memMs)} · {digitsPerMin(r)} digits/min</p></span>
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
    logEvent('sheet_start', { id: r.id, rows: r.rows, mins: r.limitMs / 60_000, stops: r.stops });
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
    setG(to);
    persist();
  };

  const toRecall = (timeUp: boolean) => {
    if (r.recallAt) return;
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
    logEvent('sheet_finish', { id: r.id, score: r.score, right: r.right, written: r.written, reached: r.reached, memMs: r.memMs, recallMs: r.recallMs });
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

export function SheetResult({ run: r, start }: { run: SheetRun; start: (x: RoundRequest) => void }) {
  const st = useStore();
  const sc = scoreSheet(r.digits, r.answer);
  const gt = groupTimes(r.memLog, r.digits.length / GROUP);
  const wrong = r.wrong.length ? r.wrong : wrongPairs(r.digits, r.answer);
  const wrongNs = [...new Set(wrong.map((w) => w.slice(0, 2)))];
  const slow = gt.moves >= 2
    ? gt.first.map((t, g) => ({ g, t })).filter((x) => x.t >= 250 && x.g !== gt.last).sort((a, b) => b.t - a.t).slice(0, 4)
    : [];
  const pics = r.reached / 2;
  const shown = Math.min(r.digits.length, Math.max(ROW, Math.ceil(Math.max(writtenUpTo(r.answer), r.reached) / ROW) * ROW));
  return (
    <div class="nx-result">
      <div class="nx-score">
        <span class="tag">{r.abandoned ? 'Stopped early' : 'Points'}</span>
        <span class="dk">{sc.score}</span>
        <span class="dsub">{sc.right} digits right · reached {r.reached} of {r.digits.length}</span>
      </div>
      <div class="kpis nx-3">
        <div class="kpi"><b>{clock(r.memMs)}</b><span>memorised{r.timeUp ? ', time up' : ''}</span></div>
        <div class="kpi"><b>{pics ? (r.memMs / 1000 / pics).toFixed(1) : '–'} s</b><span>per picture</span></div>
        <div class="kpi"><b>{digitsPerMin(r) || '–'}</b><span>digits / min</span></div>
      </div>

      <p class="lbl">Rows</p>
      {sc.rows.length ? (
        <div class="nx-list">
          {sc.rows.map((x) => (
            <div class={`nx-li ${x.pts === 0 ? 'zero' : x.err ? 'half' : 'good'}`} key={x.r}>
              <span class="k">Row {x.r + 1}</span>
              <span class="v">{x.err === 0 ? 'clean' : `${x.err} mistake${x.err > 1 ? 's' : ''}`}{x.upto < ROW ? ` · ${x.upto} written` : ''}</span>
              <span class="p">{x.pts}</span>
            </div>
          ))}
        </div>
      ) : <p class="muted small">Nothing written.</p>}

      <p class="lbl">Pairs to fix</p>
      {wrong.length ? (
        <>
          <div class="nx-list">
            {wrong.slice(0, 12).map((w, i) => {
              const want = w.slice(0, 2);
              const got = w.slice(3);
              return (
                <div class="nx-li" key={i}>
                  <span class="k">{want}</span>
                  <span class="v">{pic(st.cards[want])}</span>
                  <span class="p bad">{got === '__' ? 'blank' : `wrote ${got.replace(/_/g, '·')}`}{/^\d\d$/.test(got) && st.cards[got] ? ` ${st.cards[got].emoji || ''}` : ''}</span>
                </div>
              );
            })}
          </div>
          <button class="btn" onClick={() => start({ focus: 'list', cards: wrongNs })}>Drill {cardsWord(wrongNs.length)}</button>
        </>
      ) : <p class="muted small">{sc.written ? 'No wrong pairs. Clean!' : 'Nothing written.'}</p>}

      {slow.length > 0 && (
        <>
          <p class="lbl">Slowest stops</p>
          <div class="nx-list">
            {slow.map((x) => {
              const d = r.digits.slice(x.g * GROUP, x.g * GROUP + GROUP);
              return (
                <div class="nx-li" key={x.g}>
                  <span class="k">{d}</span>
                  <span class="v">{pic(st.cards[d.slice(0, 2)])} · {pic(st.cards[d.slice(2)])}{r.stops ? ` · ${stopName(r.journey, x.g)}` : ''}</span>
                  <span class="p">{secs(x.t)}</span>
                </div>
              );
            })}
          </div>
        </>
      )}

      <p class="lbl">The sheet</p>
      <div class="nx-sheet">
        {range(shown / ROW).map((ri) => (
          <div class="nx-row" key={ri}>
            <div class="nx-rl">Row {ri + 1}</div>
            <div class="nx-ln">
              {range(ROW / GROUP).map((j) => {
                const gi = ri * (ROW / GROUP) + j;
                return (
                  <span class="nx-cg" key={gi}>
                    {range(GROUP).map((k) => {
                      const c = gi * GROUP + k;
                      const a = r.answer[c];
                      const d = r.digits[c];
                      const cls = isBlank(a) ? 'miss' : a === d ? 'ok' : 'bad';
                      return <span key={c} class={`nx-c ${cls}`} title={cls === 'bad' ? `you wrote ${a}` : undefined}>{d}</span>;
                    })}
                  </span>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <p class="muted small">Green right, red wrong (the right digit is shown), grey not written.</p>
    </div>
  );
}
