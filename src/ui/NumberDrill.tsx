/*
 * Real numbers: the job the system exists for. A long number is shown, you turn
 * its pairs into a story, then type it back. Every pair you lose is reported
 * (and can be drilled straight away); every attempt goes into the "drills" table.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { buzz, tap } from '../core/platform';
import { seen } from '../core/scheduler';
import { recordDrill, useStore } from '../core/store';
import type { Drill } from '../core/types';
import { NUMS } from '../core/types';
import { startRoundFromOutside } from './roundBus';
import { Chip, Toggle, secs, useBack } from './shared';

type Phase = 'setup' | 'study' | 'recall' | 'result';
const LENGTHS = [4, 6, 8, 10, 12, 16, 20, 30, 40];
const getLen = () => { try { return parseInt(localStorage.getItem('drillLen') || '8', 10) || 8; } catch { return 8; } };
const saveLen = (n: number) => { try { localStorage.setItem('drillLen', String(n)); } catch { /* fine */ } };

export function NumberDrill({ onExit }: { onExit: () => void }) {
  const st = useStore();
  const learned = NUMS.filter((n) => seen(n, st.facets));
  const [len, setLen] = useState(getLen());
  const [learnedOnly, setLearnedOnly] = useState(learned.length >= 5 && learned.length < 100);
  const [phase, setPhase] = useState<Phase>('setup');
  const [digits, setDigits] = useState('');
  const [typed, setTyped] = useState('');
  const [peek, setPeek] = useState(false);
  const [res, setRes] = useState<Drill | null>(null);
  const [tick, setTick] = useState(0);
  const typedRef = useRef('');
  const peeks = useRef(0);
  const t = useRef({ shown: 0, recall: 0 });

  useBack(() => { if (phase === 'setup' || phase === 'result') onExit(); else setPhase('setup'); return true; });
  useEffect(() => {
    if (phase !== 'study') return;
    const i = setInterval(() => setTick((x) => x + 1), 250);
    return () => clearInterval(i);
  }, [phase]);

  const begin = (n = len) => {
    const pool = learnedOnly && learned.length >= 5 ? learned : NUMS;
    let d = '';
    for (let i = 0; i < n / 2; i++) d += pool[Math.floor(Math.random() * pool.length)];
    setLen(n);
    saveLen(n);
    setDigits(d);
    typedRef.current = '';
    setTyped('');
    setPeek(false);
    peeks.current = 0;
    setRes(null);
    t.current.shown = Date.now();
    setPhase('study');
  };

  const toRecall = () => { t.current.recall = Date.now(); setPhase('recall'); };

  const submit = async (answer: string) => {
    const pairs: string[] = digits.match(/../g) || [];
    const got: string[] = answer.match(/../g) || [];
    const failed = pairs.filter((p, i) => got[i] !== p);
    const drill: Drill = {
      ts: Date.now(), digits, length: digits.length, studyMs: t.current.recall - t.current.shown, recallMs: Date.now() - t.current.recall,
      answer, pairsOk: pairs.length - failed.length, pairs: pairs.length, failed, peeks: peeks.current, learnedOnly,
    };
    buzz(failed.length ? 'bad' : 'ok');
    setRes(await recordDrill(drill));
    setPhase('result');
  };

  const digit = (d: string) => {
    if (phase !== 'recall' || typedRef.current.length >= digits.length) return;
    tap();
    const v = typedRef.current + d;
    typedRef.current = v;
    setTyped(v);
    if (v.length === digits.length) submit(v);
  };
  const back = () => { typedRef.current = typedRef.current.slice(0, -1); setTyped(typedRef.current); };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (phase === 'recall' && /^\d$/.test(e.key)) digit(e.key);
      else if (phase === 'recall' && e.key === 'Backspace') back();
      else if (phase === 'study' && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toRecall(); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });

  const pairs = digits.match(/../g) || [];
  const best = st.drills.filter((d) => d.pairsOk === d.pairs).reduce((m, d) => Math.max(m, d.length), 0);
  const bestBefore = st.drills.filter((d) => d.pairsOk === d.pairs && d.id !== res?.id).reduce((m, d) => Math.max(m, d.length), 0);
  void tick;

  return (
    <div class="drill">
      <div class="bar">
        <button class="x" onClick={() => (phase === 'setup' || phase === 'result' ? onExit() : setPhase('setup'))} aria-label="Close">×</button>
        <span class="cnt grow">{phase === 'study' ? `Study · ${secs(Date.now() - t.current.shown)}` : phase === 'recall' ? `Type it back · ${typed.length}/${digits.length}` : 'Real numbers'}</span>
      </div>

      {phase === 'setup' && (
        <div>
          <h1>Real numbers</h1>
          <p class="muted">A number appears. Turn each pair into its picture and link them into a story, then tap <b>Memorised</b> and type the number back. This is the skill the whole system is for.</p>
          <p class="lbl">Digits</p>
          <div class="row">{LENGTHS.map((n) => <Chip key={n} on={len === n} onClick={() => { setLen(n); saveLen(n); }}>{n}</Chip>)}</div>
          <div class="panel">
            <Toggle label="Only cards I've learned" hint={`${learned.length} of 100 learned`} on={learnedOnly} onChange={setLearnedOnly} />
          </div>
          {best > 0 && <p class="muted small">Your longest perfect recall: {best} digits.</p>}
          <button class="btn solid" onClick={() => begin()}>Show me {len} digits</button>
          <History />
        </div>
      )}

      {phase === 'study' && (
        <div>
          <div class="bignum">{pairs.map((p, i) => (
            <span key={i}><b>{p}</b>{peek && <small>{st.cards[p]?.title}</small>}</span>
          ))}</div>
          <button class="btn" onClick={() => { if (!peek) peeks.current++; setPeek(!peek); }}>{peek ? 'Hide the pictures' : 'Peek at the pictures'}</button>
          <button class="btn solid" onClick={toRecall}>Memorised</button>
        </div>
      )}

      {phase === 'recall' && (
        <div>
          <div class="bignum typing">{pairs.map((_, i) => (
            <span key={i}><b>{typed.slice(i * 2, i * 2 + 2).padEnd(2, '·')}</b></span>
          ))}</div>
          <div class="keypad">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} onClick={() => digit(d)}>{d}</button>)}
            <button class="ghost" onClick={back} aria-label="Delete">⌫</button>
            <button onClick={() => digit('0')}>0</button>
            <button class="ghost" onClick={() => submit(typedRef.current)}>Done</button>
          </div>
        </div>
      )}

      {phase === 'result' && res && (
        <div class="done">
          <span class="tag">{res.pairsOk === res.pairs ? (res.length > bestBefore ? 'Perfect: new record!' : 'Perfect') : 'Result'}</span>
          <div class="dk">{res.pairsOk}/{res.pairs}</div>
          <p class="muted">pairs right · studied {secs(res.studyMs)} · recalled in {secs(res.recallMs)}{res.peeks ? ` · peeked ${res.peeks}×` : ''}</p>
          <div class="pairs">{pairs.map((p, i) => {
            const got = res.answer.slice(i * 2, i * 2 + 2);
            const ok = got === p;
            return (
              <div key={i} class={ok ? 'ok' : 'bad'}>
                <b>{p}</b><span>{st.cards[p]?.title}</span>{!ok && <em>you typed {got || '—'}{NUMS.includes(got) ? ` (${st.cards[got]?.title})` : ''}</em>}
              </div>
            );
          })}</div>
          {res.failed.length > 0 && <button class="btn solid" onClick={() => { onExit(); startRoundFromOutside({ focus: 'list', cards: [...new Set(res.failed)] }); }}>Drill the {new Set(res.failed).size} lost pair{res.failed.length > 1 ? 's' : ''}</button>}
          <button class={`btn${res.failed.length ? '' : ' solid'}`} onClick={() => begin(res.failed.length ? len : Math.min(40, len + 2))}>{res.failed.length ? 'Try another' : `Longer: ${Math.min(40, len + 2)} digits`}</button>
          <button class="btn" onClick={() => begin(len)}>Same length again</button>
          <button class="btn" onClick={onExit}>Done</button>
        </div>
      )}
    </div>
  );
}

function History() {
  const st = useStore();
  const last = st.drills.slice(-8).reverse();
  const lost = new Map<string, number>();
  st.drills.forEach((d) => d.failed.forEach((p) => lost.set(p, (lost.get(p) || 0) + 1)));
  const worst = [...lost.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  if (!last.length) return null;
  return (
    <>
      <p class="lbl">Recent</p>
      <div class="list">{last.map((d) => (
        <div class="item" key={d.id}><span class={`num ${d.pairsOk === d.pairs ? 'lv-mastered' : 'lv-learning'}`}>{d.length}</span>
          <span class="grow"><strong>{d.pairsOk}/{d.pairs} pairs</strong><p>studied {secs(d.studyMs)}{d.failed.length ? ` · lost ${d.failed.join(', ')}` : ''}</p></span></div>
      ))}</div>
      {worst.length > 0 && (
        <>
          <p class="lbl">Pairs you lose most</p>
          <div class="row">{worst.map(([p, k]) => <Chip key={p} onClick={() => startRoundFromOutside({ focus: 'list', cards: [p] })}><b>{p}</b> {st.cards[p]?.title} ×{k}</Chip>)}</div>
        </>
      )}
    </>
  );
}
