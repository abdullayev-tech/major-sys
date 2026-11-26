/* Progress: the 10×10 wall (rows = first digit, columns = second digit), insights, forecast. */
import { Fragment } from 'preact';
import { useState } from 'preact/hooks';
import { insights, overview, timeOfDay, type Insight } from '../core/analytics';
import { cardKnow, fluency, recallNow } from '../core/memory';
import { requestNotifications } from '../core/notify';
import { forecast } from '../core/scheduler';
import { ctx, saveSettings, useStore } from '../core/store';
import { NUMS } from '../core/types';
import { CardSheet } from './CardSheet';
import { LEVEL_NAME, Seg, openSheet, secs, toast } from './shared';
import type { RoundRequest } from './roundBus';

type Lens = 'strength' | 'speed' | 'recall';
const bucket = (x: number | null, cuts: [number, number, number]) =>
  x === null ? 'lv-new' : x >= cuts[0] ? 'lv-mastered' : x >= cuts[1] ? 'lv-solid' : x >= cuts[2] ? 'lv-learning' : 'lv-shaky';

export function Progress({ start }: { start: (r: RoundRequest) => void }) {
  const st = useStore();
  const [lens, setLens] = useState<Lens>('strength');
  const now = Date.now();
  const k = st.meta.k;
  const ov = overview(st.facets, st.reviews, now, k);
  const ins = insights(st.cards, st.facets, st.reviews, st.sessions, now, k, st.meta.kN, st.settings.letters, st.settings.instaMs, st.drills);
  const fc = forecast(ctx(now), 14);
  const tod = timeOfDay(st.reviews);
  const L = st.settings.letters;

  const cls = (n: string) => {
    if (lens === 'strength') return `lv-${cardKnow(n, st.facets, now, k).level}`;
    const fs = [st.facets[`${n}:n2i`], st.facets[`${n}:i2n`]].filter((f) => f && f.reps);
    if (!fs.length) return 'lv-new';
    if (lens === 'speed') {
      const v = fs.map((f) => fluency(f)).filter((x): x is number => x !== null);
      return bucket(v.length ? Math.min(...v) : null, [0.75, 0.5, 0.3]);
    }
    return bucket(Math.min(...fs.map((f) => recallNow(f, now, k) ?? 0)), [0.95, 0.85, 0.7]);
  };
  const legend: Record<Lens, [string, string][]> = {
    strength: [['lv-mastered', `${LEVEL_NAME.mastered} ${ov.levels.mastered}`], ['lv-solid', `Solid ${ov.levels.solid}`], ['lv-learning', `Learning ${ov.levels.learning}`], ['lv-shaky', `Shaky ${ov.levels.shaky}`], ['lv-new', `Not seen ${ov.levels.new}`]],
    speed: [['lv-mastered', 'Instant'], ['lv-solid', 'Quick'], ['lv-learning', 'Slow'], ['lv-shaky', 'Very slow'], ['lv-new', 'No data']],
    recall: [['lv-mastered', '95%+'], ['lv-solid', '85%+'], ['lv-learning', '70%+'], ['lv-shaky', 'Fading'], ['lv-new', 'Not seen']],
  };

  const act = async (i: Insight) => {
    if (i.action === 'list' && i.cards) start({ focus: 'list', cards: i.cards });
    else if (i.action === 'list-insta' && i.cards) start({ focus: 'list', cards: i.cards, speed: 'insta' });
    else if (i.action === 'confusions') start({ focus: 'confusions', size: 20 });
    else if (i.action === 'reminder' && i.hour !== undefined) {
      const t = `${String(i.hour).padStart(2, '0')}:00`;
      await saveSettings({ reminders: { ...st.settings.reminders, enabled: true, times: [t, ...st.settings.reminders.times.filter((x) => x !== t)].slice(0, 3) } });
      const ok = await requestNotifications();
      toast(ok ? `Reminder set for ${t}` : `Saved ${t}. Allow notifications to get it.`);
    }
  };
  const actLabel: Record<string, string> = { list: 'Drill these', 'list-insta': 'Insta drill', confusions: 'Mix-up round', reminder: 'Remind me then' };
  const mx = Math.max(1, ...fc);
  const mxd = Math.max(1, ...ov.perDay14);
  const day = (i: number) => new Date(now + i * 86_400_000).toLocaleDateString(undefined, { weekday: 'narrow' });

  return (
    <div>
      <h1>{ov.levels.mastered} of 100 mastered</h1>
      <p class="muted">{ov.seen ? `You'd recall about ${ov.expectedNow} of ${ov.seen} right now.` : 'Play a round to fill the wall.'}</p>
      <div class="lensbar"><Seg label="Colour by" value={lens} onChange={setLens} options={[['strength', 'Strength'], ['speed', 'Speed'], ['recall', 'Recall now']]} /></div>
      <div class="wall" role="grid" aria-label="All 100 cards">
        <span class="ax" />
        {L.map((l, d) => <span class="ax" key={`c${d}`}>{d}<small>{l}</small></span>)}
        {NUMS.map((n, i) => (
          <Fragment key={n}>
            {i % 10 === 0 && <span class="ax">{n[0]}<small>{L[+n[0]]}</small></span>}
            <button class={cls(n)} onClick={() => openSheet(<CardSheet n={n} />)} aria-label={`Card ${n}`}>{n}</button>
          </Fragment>
        ))}
      </div>
      <div class="legend">{legend[lens].map(([c, l]) => <span key={c}><i class={c} />{l}</span>)}</div>

      <div class="kpis">
        <div class="kpi"><b>{ov.streak} {ov.streak === 1 ? 'day' : 'days'}</b><span>Streak (best {ov.bestStreak})</span></div>
        <div class="kpi"><b>{ov.accuracy14 === null ? '–' : `${Math.round(ov.accuracy14 * 100)}%`}</b><span>First-try right, 14 days</span></div>
        <div class="kpi"><b>{ov.medianMs14 === null ? '–' : secs(ov.medianMs14)}</b><span>Typical recall time</span></div>
        <div class="kpi"><b>{ov.reviews}</b><span>Answers · {ov.minutes} min total</span></div>
      </div>

      <p class="lbl">What the app noticed</p>
      <div class="insights">
        {ins.map((i) => (
          <div class={`ins ${i.tone}`} key={i.id}>
            <b>{i.title}</b>
            <p>{i.body}</p>
            {i.action && <button class="chip" onClick={() => act(i)}>{actLabel[i.action]}</button>}
          </div>
        ))}
      </div>

      <p class="lbl">Coming due, next 14 days</p>
      <div class="days">{fc.map((v, i) => <i key={i} class={v ? '' : 'z'} style={{ height: `${Math.max(4, (v / mx) * 100)}%` }} title={`${v}`}><em>{v || ''}</em></i>)}</div>
      <div class="dayl">{fc.map((_, i) => <span key={i}>{i === 0 ? 'T' : day(i)}</span>)}</div>

      <p class="lbl">Answers, last 14 days</p>
      <div class="days">{ov.perDay14.map((v, i) => <i key={i} class={v ? '' : 'z'} style={{ height: `${Math.max(4, (v / mxd) * 100)}%` }} title={`${v}`} />)}</div>
      <div class="dayl">{ov.perDay14.map((_, i) => <span key={i}>{i === 13 ? 'T' : day(i - 13)}</span>)}</div>

      {tod.some((b) => b.n >= 10) && (
        <>
          <p class="lbl">By time of day (first try)</p>
          <div class="tod">{tod.map((b) => (
            <div key={b.name}><span>{b.name.replace('in the ', '').replace('late at ', '')}</span>
              <div class="tbar"><b style={{ width: `${b.n ? b.acc * 100 : 0}%` }} /></div>
              <em>{b.n ? `${Math.round(b.acc * 100)}%` : '–'}<small>{b.n ? ` · ${b.n}` : ''}</small></em></div>
          ))}</div>
        </>
      )}
    </div>
  );
}
