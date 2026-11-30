/*
 * A round. Every tap is timed:
 *   shownAt  card appears
 *   actAt    first action (tap to flip / first digit / choice / "Don't know")  → recall time
 *   ratedAt  hardness button / answer committed                               → decision time
 * Each answer is saved the moment it is given.
 *
 * Layout: the card takes the free space at the top, every control sits in a dock at the
 * bottom of the screen (thumb zone). Each card is a fresh element that deals in face down,
 * so the next card's answer can never show while the previous one turns back.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { dailyReps } from '../core/daily';
import { cardKnow, applyAnswer, blankFacet, type Answer } from '../core/memory';
import { buildRound, requeue, shuffle, type QItem } from '../core/scheduler';
import { S, endSession, logEvent, recordAnswer, sprintBest, startSession, todayPick, tuning, useStore, ctx } from '../core/store';
import type { Card, DirSetting, Focus, Input, Mode, Rating, Review, Session as Sess, Speed } from '../core/types';
import { NUMS } from '../core/types';
import { buzz, tap } from '../core/platform';
import { median } from '../core/analytics';
import { Chip, Emo, Icon, Keypad, ivShort, pic, secs, toast, until, useArmed, useBack, openSheet } from './shared';
import { CardSheet } from './CardSheet';

export interface RoundSpec {
  focus: Focus;
  items: QItem[];
  speed: Speed;
  dir: DirSetting;
  label: string;
  size: number;
  from?: number;
  to?: number;
  cards?: string[];
  mode: Mode;
  back?: 'daily'; // where "Done" goes (default: the Learn screen)
}

export const SPRINT_MS = 60_000;

type Phase = 'front' | 'typing' | 'back' | 'result' | 'done';

const REASON_NOTE: Record<string, string> = {
  'easy-but-slow': 'Counted as Good: Easy should come fast',
  'good-but-very-slow': 'Counted as Hard: that took a long time',
  'easy-instant': 'Instant: pushed further out',
};

function choices(n: string, card: Card | undefined): string[] {
  const out = [n];
  const add = (x: string) => { if (NUMS.includes(x) && !out.includes(x) && out.length < 4) out.push(x); };
  const conf: Record<string, number> = { ...(S.facets[`${n}:i2n`]?.conf || {}) };
  Object.entries(conf).sort((a, b) => b[1] - a[1]).forEach(([x]) => add(x));
  shuffle(((card?.watch || '').match(/\b\d{2}\b/g) || []).slice()).forEach(add);
  shuffle(NUMS.filter((x) => x[0] === n[0] || x[1] === n[1])).forEach(add);
  return shuffle(out);
}

/** Picture → Number: hide the answer when the card text contains it ("Energy drink 18+", "Su-27", "6-7 meme"). */
export function maskNumber(text: string, n: string): string {
  const forms = [n, `${n[0]}-${n[1]}`, `${n[0]} ${n[1]}`];
  if (n[0] === '0') forms.push(n[1]);
  let out = text;
  for (const f of forms) out = out.replace(new RegExp(`(^|[^0-9])${f.replace(/[-]/g, '\\-')}(?![0-9])`, 'g'), (_m, pre) => `${pre}${'·'.repeat(f.replace(/[^0-9]/g, '').length)}`);
  return out;
}

export function CardInfo({ card, letters }: { card: Card; letters: string[] }) {
  const code = card.n.split('').map((d) => letters[+d] || '?').join('·');
  return (
    <div class="info">
      <div><b>Link <span class="pill">{card.type || 'Link'}</span>{card.risk && <span class={`pill ${card.risk}`}>{card.risk} risk</span>}<span class="pill code">{code}</span></b>{card.link || '—'}</div>
      {card.watch && <div class="warn"><b>Watch out</b>{card.watch}</div>}
      {card.backup && <div><b>Backup picture</b>{card.backup}</div>}
      {card.notes && <div><b>Notes</b>{card.notes}</div>}
    </div>
  );
}

export function Session({ spec, onExit, onAgain }: { spec: RoundSpec; onExit: () => void; onAgain: (s: RoundSpec) => void }) {
  const st = useStore();
  const set = st.settings;
  const [sess, setSess] = useState<Sess | null>(null);
  const [queue, setQueueState] = useState<QItem[]>(spec.items);
  const qRef = useRef<QItem[]>(spec.items); // always the latest queue (misses get re-inserted)
  const setQueue = (fn: (q: QItem[]) => QItem[]) => { qRef.current = fn(qRef.current); setQueueState(qRef.current); };
  const [idx, setIdx] = useState(0);
  const [phase, setPhase] = useState<Phase>('front');
  const [typed, setTyped] = useState('');
  const [timedOut, setTimedOut] = useState(false);
  const [last, setLast] = useState<{ review: Review; picked: string } | null>(null);
  const [log, setLog] = useState<Review[]>([]);
  const [stopped, setStopped] = useState(false);
  const shownAt = useRef(0);
  const actAt = useRef(0);
  const busy = useRef(false);
  const typedRef = useRef('');
  const before = useRef<Record<string, number | null>>({});
  const startedAt = useRef(Date.now());
  const [, setClock] = useState(0); // re-render tick for the sprint countdown
  const sprintLeft = spec.mode === 'sprint' ? Math.max(0, SPRINT_MS - (Date.now() - startedAt.current)) : 0;
  const doneRef = useRef(false);
  const armed = useArmed(phase === 'result' ? `r${idx}` : queue[idx]?.study ? `s${idx}` : phase); // re-arms whenever a new button appears

  const item = queue[idx];
  const card = item ? st.cards[item.n] : undefined;
  const input: Input = !item || item.dir === 'n2i' ? 'flip' : set.i2nInput;
  const limitMs = spec.speed === 'insta' && !item?.study ? (item?.dir === 'i2n' ? set.instaMs + set.readMs : set.instaMs) : 0;
  // keyed to the card on screen only: a re-queued miss must not reshuffle the buttons mid-answer
  const opts = useMemo(() => (item && input === 'choice' ? choices(item.n, card) : []), [idx, item?.n, item?.dir, item?.repeat, input]);

  useEffect(() => {
    const now = Date.now();
    spec.items.forEach((q) => { before.current[q.n] = cardKnow(q.n, S.facets, now, S.meta.k).score; });
    startSession(spec.focus, spec.speed, spec.dir, spec.items.length, spec.mode).then((s) => { startedAt.current = Date.now(); setSess(s); });
  }, []);

  // new card on screen: start its clock (the visible state was already reset in goTo)
  useEffect(() => {
    if (!item) return;
    shownAt.current = Date.now();
    actAt.current = 0;
    busy.current = false;
  }, [idx, item?.n, item?.dir, item?.repeat]);

  const finish = useCallback(async (abandoned: boolean) => {
    if (doneRef.current) return; // quitting and the sprint clock can't both end it
    doneRef.current = true;
    if (sess) await endSession(sess, abandoned);
    setStopped(abandoned);
    setPhase('done');
  }, [sess]);

  /** Endless and sprint: keep the queue topped up with the best next cards. */
  const refill = useCallback(() => {
    const q = qRef.current;
    const recent = q.slice(Math.max(0, idx - 8)).map((x) => x.n);
    const focus: Focus = spec.mode === 'sprint' ? spec.focus : 'smart';
    let more = buildRound(ctx(), { focus, size: 10, exclude: recent });
    if (!more.length) more = buildRound(ctx(), { focus, size: 10, exclude: [q[idx]?.n].filter(Boolean) as string[] });
    if (!more.length) more = buildRound(ctx(), { focus: 'smart', size: 10, exclude: [q[idx]?.n].filter(Boolean) as string[] });
    if (more.length) setQueue((x) => [...x, ...more]);
  }, [idx, spec.mode, spec.focus]);

  /**
   * Move to card i. Everything the screen shows is reset in the same render as the index, so the
   * new card is never painted flipped (or with the last verdict) for even one frame.
   */
  const goTo = (i: number) => {
    setPhase('front');
    typedRef.current = '';
    setTyped('');
    setTimedOut(false);
    setLast(null);
    setIdx(i);
  };

  const advance = useCallback(() => {
    if (spec.mode !== 'round' && idx + 2 >= qRef.current.length) refill();
    if (idx + 1 >= qRef.current.length) finish(false);
    else goTo(idx + 1);
  }, [idx, finish, refill, spec.mode]);

  // sprint clock: one fixed deadline, independent of how fast the screen changes
  const finishRef = useRef(finish);
  finishRef.current = finish;
  useEffect(() => {
    if (spec.mode !== 'sprint' || !sess) return;
    const tick = setInterval(() => setClock((x) => x + 1), 250);
    const end = setTimeout(() => finishRef.current(false), Math.max(0, SPRINT_MS - (Date.now() - startedAt.current)));
    return () => { clearInterval(tick); clearTimeout(end); };
  }, [spec.mode, sess]);

  const commit = useCallback(async (p: { raw: number; correct: boolean; answer?: string; timedOut?: boolean; at?: number }) => {
    if (!sess || !item || busy.current) return null;
    busy.current = true;
    const now = p.at ?? Date.now();
    if (!actAt.current) actAt.current = now;
    const a: Answer = {
      session: sess.id, n: item.n, dir: item.dir, speed: spec.speed, input, pos: idx + 1, repeat: item.repeat,
      shownAt: shownAt.current, actAt: actAt.current, ratedAt: now, limitMs, timedOut: !!p.timedOut,
      answer: p.answer ?? '', correct: p.correct, raw: p.raw,
    };
    const { review } = await recordAnswer(sess, a);
    setLog((l) => [...l, review]);
    setQueue((q) => requeue(q, idx, item, review.rating === 1));
    return review;
  }, [sess, item, idx, spec.speed, input, limitMs]);

  // insta countdown (only until the first action)
  useEffect(() => {
    if (!limitMs || phase !== 'front' || !item || !sess) return;
    const left = Math.max(0, limitMs - (Date.now() - shownAt.current));
    const t = setTimeout(async () => {
      actAt.current = shownAt.current + limitMs;
      setTimedOut(true);
      buzz('warn');
      const review = await commit({ raw: 0, correct: false, timedOut: true, at: actAt.current });
      if (review) setLast({ review, picked: '' });
      setPhase('result');
    }, left);
    return () => clearTimeout(t);
  }, [phase, idx, limitMs, sess, commit]);

  const flip = () => {
    if (phase !== 'front' || !item) return;
    actAt.current = Date.now();
    tap();
    setPhase('back');
  };

  /** Number → picture: "I don't know" shows the answer now instead of waiting for the bar. */
  const dontKnow = async () => {
    if (phase !== 'front' || !item) return;
    actAt.current = Date.now();
    tap();
    if (await commit({ raw: 1, correct: false })) setPhase('result'); // the card flips to show the answer
  };

  const rate = async (raw: Rating, correct: boolean) => {
    const review = await commit({ raw, correct });
    if (!review) return;
    const note = REASON_NOTE[review.reason];
    if (note) toast(note, 1600);
    advance();
  };

  const submitNumber = async (answer: string) => {
    if (!item) return;
    const ok = answer === item.n;
    buzz(ok ? 'ok' : 'bad');
    const review = await commit({ raw: 0, correct: ok, answer });
    if (review) setLast({ review, picked: answer });
    setPhase('result');
  };

  const digit = (d: string) => {
    if (!item || (phase !== 'front' && phase !== 'typing')) return;
    if (!actAt.current) actAt.current = Date.now();
    tap();
    if (typedRef.current.length >= 2) return;
    const v = typedRef.current + d;
    typedRef.current = v;
    setTyped(v);
    if (v.length >= 2) submitNumber(v);
    else setPhase('typing');
  };
  const clearTyped = () => { typedRef.current = ''; setTyped(''); if (phase === 'typing') setPhase('front'); };
  /** Picture → number: no guessing needed (a guess would be logged as a mix-up). */
  const giveUp = () => {
    if (!item || (phase !== 'front' && phase !== 'typing') || busy.current) return;
    if (!actAt.current) actAt.current = Date.now();
    typedRef.current = '';
    setTyped('');
    submitNumber('');
  };

  const pick = (x: string) => {
    if (phase !== 'front' || !item) return;
    actAt.current = Date.now();
    setTyped(x);
    submitNumber(x);
  };

  const next = () => { if (armed()) advance(); };

  /** A look-again card (after a second miss): nothing is graded, the time spent looking is logged. */
  const looked = () => {
    if (!item?.study || !armed()) return;
    logEvent('look_again', { session: sess?.id, n: item.n, dir: item.dir, ms: Date.now() - shownAt.current });
    advance();
  };

  // correct number answers move on by themselves
  useEffect(() => {
    if (phase !== 'result' || !last || !last.review.correct) return;
    const t = setTimeout(advance, spec.speed === 'insta' ? 550 : 800);
    return () => clearTimeout(t);
  }, [phase, last, advance]);

  const quit = useCallback(() => {
    if (phase === 'done') { onExit(); return true; }
    if (!log.length) { if (sess) endSession(sess, true); onExit(); return true; }
    finish(true);
    return true;
  }, [phase, log.length, sess, finish, onExit]);
  useBack(quit);

  // keyboard (desktop testing, hardware keyboards)
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (phase === 'done') return;
      if (item?.study) { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); looked(); } return; }
      if (input === 'flip') {
        if (phase === 'front' && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); flip(); }
        else if (phase === 'front' && e.key === '?') dontKnow();
        else if (phase === 'back' && spec.speed === 'slow' && '1234'.includes(e.key) && e.key.length === 1) rate(+e.key as Rating, e.key !== '1');
        else if (phase === 'back' && spec.speed === 'insta' && (e.key === 'y' || e.key === 'n')) rate(e.key === 'y' ? 3 : 1, e.key === 'y');
        else if (phase === 'result' && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); advance(); }
      } else if (/^\d$/.test(e.key) && input === 'keypad') digit(e.key);
      else if (e.key === '?') giveUp();
      else if (e.key === 'Backspace' && phase === 'typing') clearTyped();
      else if (phase === 'result' && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); advance(); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });

  if (phase === 'done') return <Summary spec={spec} log={log} stopped={stopped} before={before.current} sessId={sess?.id || ''} onExit={onExit} onAgain={onAgain} />;
  if (!item || !card) return null;

  const facet = S.facets[`${item.n}:${item.dir}`] || blankFacet(item.n, item.dir);
  const preview = (g: Rating) => {
    if (!sess) return '';
    const now = Date.now();
    const a: Answer = { session: sess.id, n: item.n, dir: item.dir, speed: 'slow', input: 'flip', pos: 0, repeat: 0, shownAt: shownAt.current, actAt: actAt.current || now, ratedAt: now, limitMs: 0, timedOut: false, answer: '', correct: g > 1, raw: g };
    return ivShort(applyAnswer(facet, a, tuning()).review.ivDays);
  };
  const tag = item.isNew ? 'New card' : item.repeat ? 'Again: you missed it' : item.why.includes('recall') ? `Due · ${item.why}` : item.why.startsWith('score') ? 'Weak spot' : item.why === 'range' || item.why === 'picked' ? '' : item.why;
  const result = phase === 'result';
  const wrong = result && !!last && !last.review.correct;

  return (
    <div class={`session in-${input}`}>
      <div class="bar">
        <button class="x" onClick={quit} aria-label="End round">×</button>
        {spec.mode === 'round' && <><div class="prog"><b style={{ width: `${(idx / queue.length) * 100}%` }} /></div><span class="cnt">{idx + 1} / {queue.length}</span></>}
        {spec.mode === 'endless' && <><div class="prog endless"><b /></div><span class="cnt">∞ · {log.length} answered</span></>}
        {spec.mode === 'sprint' && <><div class="prog"><b style={{ width: `${(sprintLeft / SPRINT_MS) * 100}%`, transition: 'none' }} /></div><span class="cnt">{Math.ceil(sprintLeft / 1000)} s · {log.filter((r) => r.rating >= 2).length} right</span></>}
      </div>
      {spec.speed === 'insta' && (
        <div class={`timer${item.study ? ' gone' : timedOut ? ' out' : phase !== 'front' ? ' still' : ''}`}><b key={`t${idx}`} style={{ animationDuration: `${limitMs || 1}ms` }} /></div>
      )}

      {item.study ? (
        <>
          <div class="qcard deal look" key={`c${idx}`}>
            <div class="qin">
              <span class="tag">👀 Missed twice: look at it, then it's your turn</span>
              <Emo card={card} cls="emo hero" />
              <div class="sn">{item.n}</div>
              <h2>{card.title}</h2>
              <p class="scene">{card.scene}</p>
              <div class="reveal"><CardInfo card={card} letters={set.letters} /></div>
            </div>
          </div>
          <div class="dock"><button class="btn solid" onClick={looked}>Got it</button></div>
        </>
      ) : input === 'flip' ? (
        <>
          <div class="stage">
            <div class="deal" key={`c${idx}`}>
              <div class={`flip${phase !== 'front' ? ' on' : ''}`} role="button" tabIndex={0} aria-label="Show the picture" onClick={flip}>
                <div class="face front">
                  <span class="tag">{tag || 'What is the picture?'}</span>
                  <div class="big">{item.n}</div>
                  <span class="hint">{spec.speed === 'insta' ? 'Tap the moment you see it' : 'Picture it, then tap'}</span>
                </div>
                <div class="face back">
                  {timedOut && <p class="late">Too slow: counted as missed</p>}
                  <div class="bhead"><span class="bn">{item.n}</span><Emo card={card} cls="emo big" /></div>
                  <h2>{card.title}</h2>
                  <p class="scene">{card.scene}</p>
                  <CardInfo card={card} letters={set.letters} />
                </div>
              </div>
            </div>
          </div>
          <div class="dock">
            {phase === 'front' && (
              <div class="duo">
                <button class="btn line" onClick={dontKnow}>Don't know</button>
                <button class="btn solid" onClick={flip}>{spec.speed === 'insta' ? 'I see it' : 'Show the picture'}</button>
              </div>
            )}
            {phase === 'back' && spec.speed === 'slow' && (
              <div class="rate">
                {(['Forgot', 'Hard', 'Good', 'Easy'] as const).map((l, i) => (
                  <button key={l} class={`r${i}`} onClick={() => rate((i + 1) as Rating, i > 0)}>{l}<small>{preview((i + 1) as Rating)}</small></button>
                ))}
              </div>
            )}
            {phase === 'back' && spec.speed === 'insta' && (
              <div class="rate two">
                <button class="r0" onClick={() => rate(1, false)}>Missed</button>
                <button class="r3" onClick={() => rate(3, true)}>Got it<small>{secs(actAt.current - shownAt.current)}</small></button>
              </div>
            )}
            {result && <button class="btn solid" onClick={next}>Next</button>}
          </div>
        </>
      ) : (
        <>
          <div class={`qcard deal${result ? (last?.review.correct ? ' good' : ' bad') : ''}`} key={`c${idx}`}>
            <div class="qin">
              <span class="tag">{tag || 'Which number is it?'}</span>
              <Emo card={card} cls="emo hero" />
              <h2>{result ? card.title : maskNumber(card.title, item.n)}</h2>
              <p class="scene">{result ? card.scene : maskNumber(card.scene, item.n)}</p>
              {result && last && (
                <div class="reveal">
                  <p class="verdict">
                    {timedOut ? `Too slow: it's ${item.n}` : last.review.correct ? `${item.n}, yes!` : `It's ${item.n}`}
                    {last.review.correct && <small> {secs(last.review.recallMs)}</small>}
                  </p>
                  {!last.review.correct && last.picked && NUMS.includes(last.picked) && (
                    <p class="scene">You said {last.picked}: that's {pic(st.cards[last.picked])}.</p>
                  )}
                  {!last.review.correct && <CardInfo card={card} letters={set.letters} />}
                </div>
              )}
            </div>
          </div>
          <div class="dock">
            {input === 'keypad' && !wrong && (
              <>
                <div class="typed" aria-live="polite"><span>{typed[0] ?? '·'}</span><span>{typed[1] ?? '·'}</span></div>
                <Keypad onDigit={digit} onBack={clearTyped} disabled={result}
                  extra={{ label: <span class="dkn">?<small>Don't know</small></span>, aria: "I don't know", onPress: giveUp }} />
              </>
            )}
            {input === 'choice' && (
              <>
                <div class="opts">
                  {opts.map((x) => (
                    <button key={x} disabled={result} onClick={() => pick(x)}
                      class={result ? (x === item.n ? 'right' : x === typed ? 'wrong' : 'dim') : ''}>{x}</button>
                  ))}
                </div>
                {!result && <button class="btn line" onClick={giveUp}>Don't know</button>}
              </>
            )}
            {wrong && <button class="btn solid" onClick={next}>Next</button>}
          </div>
        </>
      )}
    </div>
  );
}

function Summary({ spec, log, stopped, before, sessId, onExit, onAgain }: { spec: RoundSpec; log: Review[]; stopped: boolean; before: Record<string, number | null>; sessId: string; onExit: () => void; onAgain: (s: RoundSpec) => void }) {
  const st = useStore();
  const now = Date.now();
  const first = log.filter((r) => r.repeat === 0);
  const ok = first.filter((r) => r.rating >= 2).length;
  const ms = log.filter((r) => r.rating >= 2).map((r) => r.recallMs);
  const missed = [...new Set(log.filter((r) => r.rating === 1).map((r) => r.n))];
  const ns = [...new Set(log.map((r) => r.n))];
  const learned = ns.filter((n) => before[n] === null);
  const up = ns.filter((n) => before[n] !== null && (cardKnow(n, st.facets, now, st.meta.k).score ?? 0) > (before[n] ?? 0) + 2);
  const adjusted = log.filter((r) => r.reason === 'easy-but-slow' || r.reason === 'good-but-very-slow').length;
  const instant = log.filter((r) => r.reason === 'easy-instant' || r.reason === 'insta-fast' || r.reason === 'fast').length;
  const nextDue = Object.values(st.facets).filter((f) => f.reps && f.due > now).sort((a, b) => a.due - b.due)[0];
  const chips = (a: string[]) => a.map((n) => <Chip key={n} onClick={() => openSheet(<CardSheet n={n} />)}><b>{n}</b> {pic(st.cards[n])}</Chip>);
  const daily = spec.focus === 'daily' ? dailyReps(st.sessions, todayPick(now)) : null;

  const again = (focus: Focus = spec.focus) => {
    const c = ctx();
    let used = focus;
    let items = buildRound(c, { focus, size: spec.size, from: spec.from, to: spec.to, cards: spec.cards });
    if (!items.length) { used = 'smart'; items = buildRound(c, { focus: 'smart', size: spec.size }); }
    if (!items.length) { toast('No cards to play'); return; }
    onAgain({ ...spec, focus: used, items });
  };
  const right = log.filter((r) => r.rating >= 2).length;
  const best = spec.mode === 'sprint' ? sprintBest(spec.speed, sessId) : 0;
  const againLabel = spec.mode === 'sprint' ? 'Sprint again' : spec.mode === 'endless' ? 'Keep going' : spec.focus === 'daily' ? 'One more rep' : 'Another round';

  return (
    <div class="done">
      {spec.mode === 'sprint' ? (
        <>
          <span class="tag">{right > best && best > 0 ? 'New record!' : 'Sprint over'}</span>
          <div class="dk">{right}</div>
          <p class="muted">right in 60 s · {best ? `best before: ${best}` : 'your first sprint'}{ms.length ? ` · typical recall ${secs(median(ms))}` : ''}</p>
        </>
      ) : (
        <>
          <span class="tag">{spec.mode === 'endless' ? `Session saved · ${log.length} answers` : stopped ? 'Round stopped: every answer is saved' : daily ? '🎯 Daily 3 rep done' : 'Round complete'}</span>
          <div class="dk">{first.length ? Math.round((ok / first.length) * 100) : 0}%</div>
          <p class="muted">{ok} of {first.length} right on the first try{ms.length ? ` · typical recall ${secs(median(ms))}` : ''}</p>
        </>
      )}
      <div class="moves">
        {daily && !stopped && (
          <p class="note good">
            <Icon name="bolt" /> {daily.done >= daily.total ? `All ${daily.total} reps done today. These three are locked in.` : `${daily.done} of ${daily.total} reps done. Next rep ${until(daily.nextAt, now)}: spacing them out is what makes them stick.`}
          </p>
        )}
        {instant > 0 && <p class="note good"><Icon name="bolt" /> {instant} instant answer{instant > 1 ? 's' : ''}: these are moving far out.</p>}
        {adjusted > 0 && <p class="note">{adjusted} slow "Easy"/"Good" answer{adjusted > 1 ? 's were' : ' was'} counted one step lower. Easy means instant.</p>}
        {learned.length > 0 && <p class="note">{learned.length} new card{learned.length > 1 ? 's' : ''} met for the first time.</p>}
        {up.length > 0 && <><p class="lbl">Got stronger</p><div class="row">{chips(up)}</div></>}
        {missed.length > 0 && <><p class="lbl">Missed: coming back soon</p><div class="row">{chips(missed)}</div></>}
        {nextDue && !daily && <p class="muted">Next review {until(nextDue.due, now)} ({nextDue.n}).</p>}
      </div>
      {spec.back === 'daily' && <button class="btn solid" onClick={onExit}>Back to Daily 3</button>}
      <button class={`btn${spec.back === 'daily' ? '' : ' solid'}`} onClick={() => again()}>{againLabel}</button>
      {missed.length > 0 && spec.focus !== 'list' && <button class="btn" onClick={() => onAgain({ ...spec, mode: 'round', focus: 'list', cards: missed, items: buildRound(ctx(), { focus: 'list', size: 100, cards: missed }) })}>Drill the {missed.length} missed</button>}
      {spec.back !== 'daily' && <button class="btn" onClick={onExit}>Done</button>}
    </div>
  );
}
