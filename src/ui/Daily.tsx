/*
 * Daily 3: three cards a day, learned deeply. Pick them (or take the suggestion), study each one
 * face up with its look-alikes, link the three into one story, then repeat them four times
 * as the day goes on. On top of normal practice: nothing else changes or waits for it.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { DAILY_N, DECK_SIZE, REP_LABELS, dailyReps, dayOf, deckCore, rankForDaily, recentPicks, suggestDaily, todaysNumber } from '../core/daily';
import { cardKnow } from '../core/memory';
import { copyText } from '../core/platform';
import { dailyPrompt } from '../core/prompt';
import { partnersOf, seen, type Partner } from '../core/scheduler';
import { S, ctx, saveDaily, useStore } from '../core/store';
import type { Card, DailyPick } from '../core/types';
import { NUMS } from '../core/types';
import { CardSheet } from './CardSheet';
import type { DrillPreset } from './NumberDrill';
import type { RoundRequest } from './roundBus';
import { Emo, closeSheet, openSheet, pic, toast, until, useBack } from './shared';

type View = 'home' | 'pick' | 'study';

const dateLabel = (now: number) => new Date(now).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

export function Daily({ start, onExit, recallNumber }: { start: (r: RoundRequest) => void; onExit: () => void; recallNumber: (p: DrillPreset) => void }) {
  const st = useStore();
  const now = Date.now();
  const pick = st.daily[dayOf(now)];
  const [view, setView] = useState<View>(pick ? 'home' : 'pick');
  useBack(() => { if (view !== 'home' && pick) setView('home'); else onExit(); return true; });
  const rep = () => pick && start({ focus: 'daily', cards: pick.cards, back: 'daily' });

  return (
    <div class="daily-screen">
      <div class="bar">
        <button class="x" onClick={() => (view !== 'home' && pick ? setView('home') : onExit())} aria-label="Close">×</button>
        <span class="cnt grow">🎯 Daily 3 · {dateLabel(now)}</span>
      </div>
      {view === 'pick' || !pick ? (
        <PickView current={pick} onDone={(fresh) => setView(fresh ? 'study' : 'home')} />
      ) : view === 'study' ? (
        <StudyView pick={pick} onStart={rep} />
      ) : (
        <Home pick={pick} start={start} rep={rep} study={() => setView('study')} change={() => setView('pick')} recallNumber={recallNumber} />
      )}
    </div>
  );
}

/* ---------------- pick ---------------- */

function PickView({ current, onDone }: { current?: DailyPick; onDone: (fresh: boolean) => void }) {
  const st = useStore();
  const now = Date.now();
  const [draft, setDraft] = useState<{ n: string; why: string }[]>(() =>
    current ? current.cards.map((n, i) => ({ n, why: current.why[i] || '' })) : suggestDaily(ctx(now), recentPicks(st.daily, now)));
  const reps = dailyReps(st.sessions, current);

  const save = async () => {
    const cards = draft.map((d) => d.n);
    const same = current && current.cards.join() === cards.join();
    if (same) { onDone(false); return; }
    await saveDaily({
      day: dayOf(now), cards, why: draft.map((d) => d.why), pickedAt: Date.now(),
      scoreBefore: cards.map((n) => cardKnow(n, S.facets, now, S.meta.k).score), story: '',
    });
    onDone(true);
  };
  const swap = (i: number) => openSheet(<SwapSheet taken={draft.map((d) => d.n)} slot={draft[i]} onPick={(n, why) => { closeSheet(); setDraft(draft.map((d, j) => (j === i ? { n, why } : d))); }} />);

  return (
    <div>
      <h1>Today's 3</h1>
      <p class="muted">Three cards to learn deeply today, on top of your normal practice. You'll study each one with the cards it gets mixed up with, link the three into a story, and repeat them 4 times as the day goes on.</p>
      <div class="picklist">
        {draft.map((d, i) => {
          const c = st.cards[d.n];
          return (
            <div class="pickrow" key={i}>
              <button class="ptile" onClick={() => openSheet(<CardSheet n={d.n} />)}><Emo card={c} cls="emo" /><b>{d.n}</b></button>
              <span class="grow"><strong>{c?.title}</strong><small>{d.why}</small></span>
              <button class="chip" onClick={() => swap(i)}>Swap</button>
            </div>
          );
        })}
      </div>
      {current && reps.done > 0 && <p class="muted small">Changing them starts today's reps again ({reps.done} done so far).</p>}
      <button class="btn solid" disabled={draft.length < DAILY_N} onClick={save}>{current ? 'Keep these 3' : 'Start with these 3'}</button>
      {current && <button class="btn" onClick={() => onDone(false)}>Cancel</button>}
    </div>
  );
}

function SwapSheet({ taken, slot, onPick }: { taken: string[]; slot: { n: string }; onPick: (n: string, why: string) => void }) {
  const st = useStore();
  const c = ctx();
  const ex = new Set(taken);
  const ideas = rankForDaily(c, ex).slice(0, 8);
  const fresh = NUMS.filter((n) => !seen(n, st.facets) && !ex.has(n)).slice(0, 6);
  return (
    <div>
      <h2>Swap {slot.n} for…</h2>
      {ideas.length > 0 && <>
        <p class="lbl">Need it most</p>
        <div class="list">{ideas.map((s) => (
          <button class="item" key={s.n} onClick={() => onPick(s.n, s.why)}>
            <span class="num lv-learning">{s.n}</span>
            <span class="grow"><strong>{pic(st.cards[s.n])}</strong><p>{s.why}</p></span>
          </button>
        ))}</div>
      </>}
      {fresh.length > 0 && <>
        <p class="lbl">Not met yet</p>
        <div class="row">{fresh.map((n) => <button class="chip" key={n} onClick={() => onPick(n, 'New: learn it properly from day one')}><b>{n}</b> {pic(st.cards[n])}</button>)}</div>
      </>}
      <p class="lbl">Any number</p>
      <div class="pickgrid">{NUMS.map((n) => <button key={n} disabled={ex.has(n)} onClick={() => onPick(n, 'Picked by hand')}>{n}</button>)}</div>
      <button class="btn" onClick={closeSheet}>Cancel</button>
    </div>
  );
}

/* ---------------- study ---------------- */

const TIPS = ['Make it bigger, louder or stranger than real life.', 'Put yourself in the scene: you are holding it, it is happening to you.', 'Add a sound, a smell or a texture.'];

/** The sentence that tells a card apart from a look-alike: its own warning, the other's, or a prompt. */
function difference(a: Card, b: Card): string {
  const mentions = (c: Card, n: string) => (c.watch || '').match(/\b\d{2}\b/g)?.includes(n);
  if (mentions(a, b.n)) return a.watch;
  if (mentions(b, a.n)) return b.watch;
  return 'Give one of them a detail the other could never have, and see it now.';
}

function StudyView({ pick, onStart }: { pick: DailyPick; onStart: () => void }) {
  const st = useStore();
  const [step, setStep] = useState(0);
  const [story, setStory] = useState(pick.story);
  const steps = pick.cards.length + 1;
  const reps = dailyReps(st.sessions, pick);
  const go = reps.done === 0 ? 'Start rep 1' : reps.done < reps.total && Date.now() >= reps.nextAt ? `Start rep ${reps.done + 1}` : 'Practise them now';
  const saveStory = () => { if (story.trim() !== pick.story) saveDaily({ ...pick, story: story.trim() }); };
  useEffect(() => { window.scrollTo(0, 0); }, [step]);

  const dots = <div class="steps">{Array.from({ length: steps }, (_, i) => <i key={i} class={i < step ? 'done' : i === step ? 'on' : ''} />)}</div>;

  if (step < pick.cards.length) {
    const n = pick.cards[step];
    const card = st.cards[n];
    const partners = partnersOf(n, ctx()).slice(0, 2);
    const fs = [st.facets[`${n}:n2i`], st.facets[`${n}:i2n`]].filter((f) => f && f.reps);
    const lapses = fs.reduce((s, f) => s + f.lapses, 0);
    const misses = fs.reduce((s, f) => s + f.ng, 0);
    const letters = n.split('').map((d) => `${d} = ${st.settings.letters[+d] || '?'}`).join(' · ');
    return (
      <div class="study-wrap">
        {dots}
        <div class="study deal" key={n}>
          <Emo card={card} cls="emo hero" />
          <div class="sn">{n}</div>
          <h2>{card.title}</h2>
          {card.scene && <p class="scene">{card.scene}</p>}
          <div class="info">
            <div><b>Why it's {n}</b>{card.link || <button class="chip" onClick={() => openSheet(<CardSheet n={n} />)}>No link yet: add one</button>}</div>
            <div><b>Your letter code</b><span class="code-big">{letters}</span></div>
            {lapses >= 3 && (
              <div class="warn"><b>This picture keeps failing</b>Forgotten {lapses}× ({misses} misses). More repetition won't fix a weak picture.
                {card.backup ? <button class="chip" onClick={() => openSheet(<CardSheet n={n} swap />)}>Try the backup: {card.backup}</button> : <button class="chip" onClick={() => openSheet(<CardSheet n={n} />)}>Make the scene stronger</button>}
              </div>
            )}
            <div><b>Make it vivid</b>{TIPS[step % TIPS.length]}</div>
          </div>
        </div>
        {partners.length > 0 && <Contrast card={card} partners={partners} />}
        <div class="dock">
          <button class="btn solid" onClick={() => setStep(step + 1)}>{step + 1 < pick.cards.length ? 'Next card' : 'Link the three'}</button>
        </div>
      </div>
    );
  }

  const cs = pick.cards.map((n) => st.cards[n]);
  return (
    <div class="study-wrap">
      {dots}
      <h1>Link them into one story</h1>
      <p class="muted">One short, silly scene where each picture crashes into the next. The order matters: it is also today's number.</p>
      <div class="chain">{cs.map((c, i) => (
        <span key={c.n}>{i > 0 && <i>→</i>}<b><Emo card={c} cls="emo" />{c.n}</b><small>{c.title}</small></span>
      ))}</div>
      <label class="field"><span>Your story (optional, only for you)</span>
        <textarea rows={3} value={story} placeholder={`e.g. The ${cs[0]?.title} smashes into the ${cs[1]?.title}, which lands on the ${cs[2]?.title}…`}
          onInput={(e) => setStory((e.target as HTMLTextAreaElement).value)} onBlur={saveStory} /></label>
      <p class="muted small">Tonight, type {todaysNumber(pick).match(/../g)?.join(' ')} back from the story alone.</p>
      <div class="dock">
        <button class="btn solid" onClick={() => { saveStory(); onStart(); }}>{go}</button>
        <button class="btn" onClick={() => setStep(0)}>Study them again</button>
      </div>
    </div>
  );
}

function Contrast({ card, partners }: { card: Card; partners: Partner[] }) {
  const st = useStore();
  return (
    <div class="contrast">
      <p class="lbl">Don't mix it up with</p>
      {partners.map((p) => {
        const other = st.cards[p.n];
        if (!other) return null;
        return (
          <div class="vs" key={p.n}>
            <div class="pair">
              {[card, other].map((c, i) => (
                <span key={c.n}>{i > 0 && <em>vs</em>}<Emo card={c} cls="emo" /><b>{c.n}</b><strong>{c.title}</strong><small>{c.scene || c.link}</small></span>
              ))}
            </div>
            <p>{p.from === 'mixup' ? <b>Mixed up {p.count}×. </b> : ''}{difference(card, other)}</p>
          </div>
        );
      })}
    </div>
  );
}

/* ---------------- home (after picking) ---------------- */

function Home({ pick, start, rep, study, change, recallNumber }: { pick: DailyPick; start: (r: RoundRequest) => void; rep: () => void; study: () => void; change: () => void; recallNumber: (p: DrillPreset) => void }) {
  const st = useStore();
  const now = Date.now();
  const reps = dailyReps(st.sessions, pick);
  const ready = reps.done < reps.total && now >= reps.nextAt;
  const all = reps.done >= reps.total;
  const core = deckCore(st.daily, now);
  const yesterday = st.daily[dayOf(now, -1)];
  const before = st.daily[dayOf(now, -2)];
  const [story, setStory] = useState(pick.story);
  const saved = useRef(pick.story);
  const saveStory = () => { const v = story.trim(); if (v !== saved.current) { saved.current = v; saveDaily({ ...pick, story: v }); } };
  const tried = st.drills.filter((d) => d.daily === pick.day);
  const number = todaysNumber(pick);
  const recall = () => recallNumber({ digits: number, day: pick.day, story: pick.story });
  const ai = async () => {
    const c = ctx();
    const partners: Record<string, Card[]> = {};
    for (const n of pick.cards) partners[n] = partnersOf(n, c).slice(0, 3).map((p) => st.cards[p.n]).filter(Boolean);
    const ok = await copyText(dailyPrompt(st.settings.letters, pick.cards.map((n) => st.cards[n]), partners));
    toast(ok ? 'Prompt copied: paste it into any AI chat, then paste the answer into Cards → Import' : 'Could not copy', 3500);
  };

  return (
    <div>
      <div class="trio">
        {pick.cards.map((n, i) => {
          const c = st.cards[n];
          const was = pick.scoreBefore[i];
          const is = cardKnow(n, st.facets, now, st.meta.k).score;
          return (
            <button key={n} class="ttile" onClick={() => openSheet(<CardSheet n={n} />)}>
              <Emo card={c} cls="emo" />
              <b>{n}</b>
              <span>{c?.title}</span>
              <small>{was === null ? (is === null ? 'new' : `new → ${is}`) : `${was} → ${is ?? '–'}`}</small>
            </button>
          );
        })}
      </div>

      <div class="ladder" aria-label={`${reps.done} of ${reps.total} reps done`}>
        {REP_LABELS.map((l, i) => {
          const done = i < reps.done;
          const next = i === reps.done;
          return (
            <div key={l} class={done ? 'done' : next ? (ready ? 'ready' : 'next') : ''}>
              <i>{done ? '✓' : i + 1}</i>
              <b>{i === 0 ? 'Learn' : l}</b>
              <small>{done ? new Date(reps.at[i]).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : next ? (ready ? 'ready' : until(reps.nextAt, now)) : ''}</small>
            </div>
          );
        })}
      </div>

      {reps.done === 0 ? (
        <button class="btn solid" onClick={study}>Study them · about 2 min</button>
      ) : all ? (
        <>
          <p class="note good">🔒 All {reps.total} reps done. Tomorrow's and the day after's deck bring them back once more.</p>
          <button class="btn solid" onClick={recall}>Recall today's number{tried.length ? ` again (best ${Math.max(...tried.map((d) => d.pairsOk))}/${DAILY_N})` : ''}</button>
        </>
      ) : ready ? (
        <button class="btn solid" onClick={rep}>Rep {reps.done + 1} of {reps.total} now · under a minute</button>
      ) : (
        <>
          <p class="note">⏳ Rep {reps.done + 1} opens {until(reps.nextAt, now)}{st.settings.reminders.enabled ? ": you'll get a reminder" : ''}. The gap is the point: recalling after a pause is what makes it stick.</p>
          <button class="btn" onClick={rep}>Practise now anyway (won't count as a rep)</button>
        </>
      )}

      <p class="lbl">Today's number</p>
      <div class="bignum small">{pick.cards.map((n) => <span key={n}><b>{n}</b><small><Emo card={st.cards[n]} cls="emo" /></small></span>)}</div>
      <label class="field story"><span>Your story linking the three</span>
        <textarea rows={2} value={story} placeholder="Write the scene that links them, in order" onInput={(e) => setStory((e.target as HTMLTextAreaElement).value)} onBlur={saveStory} /></label>
      {!all && reps.done > 0 && <button class="btn" onClick={recall}>Recall today's number{tried.length ? ` (best ${Math.max(...tried.map((d) => d.pairsOk))}/${DAILY_N})` : ''}</button>}

      <p class="lbl">Daily deck</p>
      <button class="deckrow" onClick={() => start({ focus: 'dailydeck', cards: core, size: DECK_SIZE, back: 'daily' })}>
        <span class="grow">
          <strong>{DECK_SIZE} cards: the last three days' picks + their look-alikes</strong>
          <small>Today {pick.cards.join(' ')}{yesterday ? ` · yesterday ${yesterday.cards.join(' ')}` : ''}{before ? ` · day before ${before.cards.join(' ')}` : ''} · then the cards you mix them up with or miss most</small>
        </span>
        <span class="go small">Play</span>
      </button>

      <button class="btn" onClick={study}>Study them again</button>
      <button class="btn" onClick={ai}>Ask an AI to sharpen these 3</button>
      <button class="btn" onClick={change}>Change today's 3</button>
    </div>
  );
}

/** Learn screen: the Daily 3 at a glance. */
export function DailyStrip({ open }: { open: () => void }) {
  const st = useStore();
  const now = Date.now();
  const pick = st.daily[dayOf(now)];
  if (!pick) {
    const seenN = NUMS.filter((n) => seen(n, st.facets)).length;
    return (
      <button class="dailystrip" onClick={open}>
        <span class="target" aria-hidden="true">🎯</span>
        <span class="grow"><b>Daily 3</b><small>{seenN ? 'Pick 3 cards to learn deeply today' : 'Learn 3 cards properly today'}</small></span>
        <span class="go small">Pick</span>
      </button>
    );
  }
  const reps = dailyReps(st.sessions, pick);
  const ready = reps.done < reps.total && now >= reps.nextAt;
  const sub = reps.done === 0 ? 'Study them to start' : reps.done >= reps.total ? 'Locked in for today' : ready ? `Rep ${reps.done + 1} is ready` : `Rep ${reps.done + 1} ${until(reps.nextAt, now)}`;
  return (
    <button class={`dailystrip${ready || reps.done === 0 ? ' hot' : ''}`} onClick={open}>
      <span class="mini">{pick.cards.map((n) => <span key={n}><Emo card={st.cards[n]} cls="emo" /><b>{n}</b></span>)}</span>
      <span class="grow"><b>Daily 3</b><small>{sub}</small>
        <span class="dots">{Array.from({ length: reps.total }, (_, i) => <i key={i} class={i < reps.done ? 'on' : i === reps.done && ready ? 'ready' : ''} />)}</span>
      </span>
    </button>
  );
}
