/* Home: one big "start" deck, coach tips, and every way to train. Nothing here is ever locked. */
import { useState } from 'preact/hooks';
import { overview } from '../core/analytics';
import { fluency } from '../core/memory';
import { HARD_PER_ROUND, confusionPairs, dueList, hardCard, smartPlan, unseenCount, weakRank } from '../core/scheduler';
import { ctx, saveSettings, sprintBest, useStore } from '../core/store';
import { NUMS } from '../core/types';
import { CardSheet } from './CardSheet';
import { DailyStrip } from './Daily';
import { WelcomeBack, saveEverything } from './Move';
import type { RoundRequest } from './roundBus';
import { Chip, Icon, Seg, closeSheet, openSheet, pic, until } from './shared';

interface Tip { id: string; text: string; label: string; go: () => void }

export function Learn({ start, openNumbers, openDaily }: { start: (r: RoundRequest) => void; openNumbers: () => void; openDaily: () => void }) {
  const st = useStore();
  const set = st.settings;
  const now = Date.now();
  const c = ctx(now);
  const plan = smartPlan(c, set.roundSize, () => 0.5);
  const total = plan.due.length + plan.other.length + plan.fresh.length + plan.extra.length;
  const extraNew = plan.extra.filter((q) => q.isNew).length;
  const extraOld = plan.extra.length - extraNew;
  const dueAll = dueList(c, set.dir).length;
  const weak = weakRank(c);
  const unseen = unseenCount(c);
  const pairs = confusionPairs(st.facets).filter((p) => p.count >= 2);
  const ov = overview(st.facets, [], now, st.meta.k);
  const upcoming = Object.values(st.facets).filter((f) => f.reps && f.due > now).sort((a, b) => a.due - b.due);
  const best = sprintBest(set.speed);
  const perfect = st.drills.filter((d) => d.pairsOk === d.pairs && !d.daily).reduce((m, d) => Math.max(m, d.length), 0);

  // ---- coach: suggestions only, never a gate
  const tips: Tip[] = [];
  if (dueAll > 0) tips.push({ id: 'due', text: `${dueAll} card${dueAll > 1 ? 's are' : ' is'} fading. Reviewing them first keeps the most in your head.`, label: 'Review now', go: () => start({ focus: 'smart' }) });
  const hard = NUMS.filter((n) => hardCard(n, st.facets));
  if (hard.length > HARD_PER_ROUND) tips.push({ id: 'hard', text: `${hard.length} cards keep failing. Rounds take only ${HARD_PER_ROUND} of them at a time so the rest can stick; Daily 3 studies them properly.`, label: 'Daily 3', go: openDaily });
  // advice only: new cards are never capped (the owner's log: 100 cards met in 16 hours, the last 30 missed half the time)
  if (c.newToday >= 10) tips.push({ id: 'many-new', text: `You met ${c.newToday} new cards today. They stick better if you let them settle: a Weakest round now, more new ones later or tomorrow.`, label: 'Weakest 30', go: () => start({ focus: 'weak', size: 30 }) });
  if (pairs.length) tips.push({ id: 'pairs', text: `You mix up ${pairs[0].a} ↔ ${pairs[0].b}. A mix-up round puts them side by side.`, label: 'Mix-up round', go: () => start({ focus: 'confusions', size: 20 }) });
  const slow = NUMS.filter((n) => [st.facets[`${n}:n2i`], st.facets[`${n}:i2n`]].some((f) => f && f.latN >= 2 && (fluency(f) ?? 1) < 0.45));
  if (slow.length >= 5) tips.push({ id: 'slow', text: `${slow.length} cards are known but slow. Insta drills turn them into reflexes.`, label: 'Insta drill', go: () => start({ focus: 'list', cards: slow, speed: 'insta' }) });
  if (!st.drills.length && ov.seen >= 20) tips.push({ id: 'numbers', text: 'Try Real numbers: memorise a long number the way the system is meant to be used.', label: 'Real numbers', go: openNumbers });
  if (!dueAll && unseen > 0 && ov.seen >= 10 && c.newToday < 10) tips.push({ id: 'new', text: `${unseen} cards still to meet. Keep the momentum.`, label: '+20 new', go: () => start({ focus: 'new', size: 20 }) });
  if (st.reviews.length >= 50 && now - st.meta.lastBackupAt > 7 * 86_400_000) tips.push({ id: 'save', text: `Last full save: ${st.meta.lastBackupAt ? 'over a week ago' : 'never'}. One file keeps everything safe when you update the app.`, label: 'Save now', go: () => saveEverything('share') });
  if (!tips.length && ov.seen) tips.push({ id: 'endless', text: 'Everything is on track. Play as long as you like: Endless always serves the best next card.', label: 'Endless', go: () => start({ focus: 'smart', mode: 'endless' }) });

  const parts = [
    plan.due.length && `${plan.due.length} due`,
    plan.other.length && `${plan.other.length} other way round`,
    plan.fresh.length + extraNew && `${plan.fresh.length + extraNew} new`,
    extraOld && `${extraOld} extra practice`,
  ].filter(Boolean).join(' · ');

  const fresh = !st.reviews.length && !st.sessions.length;
  return (
    <div>
      {fresh && <WelcomeBack />}
      <div class="stack"><i /><i />
        <button class="deckbtn" onClick={() => start({ focus: 'smart' })}>
          <span class="tag">{!ov.seen ? 'Your first round' : dueAll ? 'Your next round' : 'Nothing is fading: keep going'}</span>
          <span class="dk">{total}</span>
          <span class="dsub">{parts}</span>
          <span class="go">Start</span>
          {!dueAll && upcoming[0] && <span class="dsub small">Next review due {until(upcoming[0].due, now)}</span>}
        </button>
      </div>

      <DailyStrip open={openDaily} />

      {tips.length > 0 && (
        <div class="coach">
          {tips.slice(0, 2).map((t) => (
            <div key={t.id}><p>{t.text}</p><button class="chip" onClick={t.go}>{t.label}</button></div>
          ))}
        </div>
      )}

      <p class="lbl">Speed</p>
      <Seg label="Speed" value={set.speed} onChange={(v) => saveSettings({ speed: v })}
        options={[['insta', <span class="ico"><Icon name="bolt" />Insta {(set.instaMs / 1000).toFixed(1)} s</span>], ['slow', <span class="ico"><Icon name="think" />No limit</span>]]} />
      <p class="muted small">{set.speed === 'insta'
        ? 'Tap before the bar runs out. Shows what you know without thinking.'
        : 'Take your time, then say how hard it was. Slow "Easy" answers count as Good.'}</p>

      <p class="lbl">Direction</p>
      <Seg label="Direction" value={set.dir} onChange={(v) => saveSettings({ dir: v })}
        options={[['n2i', '47 → picture'], ['i2n', 'picture → 47'], ['mix', 'Both']]} />

      <p class="lbl">Round length</p>
      <div class="row">{[10, 20, 30, 50, 100].map((s) => <Chip key={s} on={set.roundSize === s} onClick={() => saveSettings({ roundSize: s })}>{s === 100 ? 'All' : s}</Chip>)}</div>

      <p class="lbl">More ways to train</p>
      <div class="modes">
        <button onClick={() => start({ focus: 'smart', mode: 'endless' })}>
          <i aria-hidden="true">♾️</i><b>Endless</b><small>Never stops. Always the best next card.</small>
        </button>
        <button onClick={() => start({ focus: ov.seen ? 'known' : 'smart', mode: 'sprint' })}>
          <i aria-hidden="true">⏱️</i><b>60-s Sprint</b><small>{best ? `Your best: ${best} right` : 'How many can you get in a minute?'}</small>
        </button>
        <button onClick={openNumbers}>
          <i aria-hidden="true">🔢</i><b>Real numbers</b><small>{perfect ? `Longest perfect: ${perfect} digits` : 'Memorise a long number, type it back'}</small>
        </button>
      </div>

      <p class="lbl">Weakest first</p>
      <div class="row">
        {[10, 30, 50].map((s) => <Chip key={s} disabled={!weak.length} onClick={() => start({ focus: 'weak', size: s })}>Top {s}</Chip>)}
        {pairs.length > 0 && <Chip onClick={() => start({ focus: 'confusions', size: 20 })}>Mix-ups ({pairs.length})</Chip>}
      </div>
      {!weak.length && <p class="muted small">Play a round first: the weakest list fills as you answer.</p>}

      <p class="lbl">New cards {unseen ? <span class="muted">· {unseen} not met yet</span> : null}</p>
      {unseen ? (
        <div class="row">
          {[10, 20].map((s) => <Chip key={s} onClick={() => start({ focus: 'new', size: s })}>+{Math.min(s, unseen)}</Chip>)}
          <Chip onClick={() => start({ focus: 'new', size: 100 })}>All {unseen}</Chip>
          <Chip onClick={() => openSheet(<RangeSheet start={start} />)}>Pick a range…</Chip>
        </div>
      ) : (
        <div class="row"><span class="muted small">All 100 met.</span><Chip onClick={() => openSheet(<RangeSheet start={start} />)}>Play a range…</Chip></div>
      )}

      {ov.seen > 0 && (
        <div class="status">
          <p>Right now you'd recall about <b>{ov.expectedNow}</b> of your <b>{ov.seen}</b> cards.</p>
          <p class="muted small">{dueAll} due now · {ov.levels.mastered} mastered{ov.levels.new ? ` · ${ov.levels.new} not seen` : ''}</p>
        </div>
      )}

      {weak.length > 0 && (
        <>
          <p class="lbl">Trouble numbers</p>
          <div class="row">{weak.slice(0, 6).map((w) => <Chip key={w.n} onClick={() => openSheet(<CardSheet n={w.n} />)}><b>{w.n}</b> {pic(st.cards[w.n])}</Chip>)}</div>
        </>
      )}
    </div>
  );
}

function RangeSheet({ start }: { start: (r: RoundRequest) => void }) {
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(99);
  const presets: [number, number][] = [[0, 49], [50, 99], [0, 79], [0, 99]];
  const num = (v: string) => Math.max(0, Math.min(99, parseInt(v, 10) || 0));
  return (
    <div>
      <h2>Play a range</h2>
      <p class="muted">Every card in the range, seen or not. Good for a quick placement run over numbers you already know: Insta mode + Easy sends known cards weeks away.</p>
      <div class="row">{presets.map(([a, b]) => <Chip key={`${a}${b}`} on={from === a && to === b} onClick={() => { setFrom(a); setTo(b); }}>{String(a).padStart(2, '0')}–{b}</Chip>)}</div>
      <div class="range">
        <label class="field"><span>From</span><input inputMode="numeric" value={String(from).padStart(2, '0')} onChange={(e) => setFrom(num((e.target as HTMLInputElement).value))} /></label>
        <label class="field"><span>To</span><input inputMode="numeric" value={String(to).padStart(2, '0')} onChange={(e) => setTo(num((e.target as HTMLInputElement).value))} /></label>
      </div>
      <button class="btn solid" onClick={() => { closeSheet(); start({ focus: 'range', from, to, size: 100 }); }}>Start {Math.abs(to - from) + 1} cards</button>
      <button class="btn" onClick={closeSheet}>Cancel</button>
    </div>
  );
}
