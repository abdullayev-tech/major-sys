/* Home: one big "start" deck plus focused drills. */
import { useState } from 'preact/hooks';
import { overview } from '../core/analytics';
import { buildRound, confusionPairs, dueList, newLeftToday, newList, weakRank } from '../core/scheduler';
import { ctx, saveSettings, useStore } from '../core/store';
import { Chip, Icon, Seg, closeSheet, openSheet, until } from './shared';
import { CardSheet } from './CardSheet';
import type { RoundRequest } from './roundBus';

export function Learn({ start }: { start: (r: RoundRequest) => void }) {
  const st = useStore();
  const set = st.settings;
  const now = Date.now();
  const c = ctx(now);
  const smart = buildRound(c, { focus: 'smart', size: set.roundSize, rnd: () => 0.5 });
  const nNew = smart.filter((q) => q.isNew).length;
  const nFirst = smart.filter((q) => q.why === 'first time this way').length;
  const nDue = smart.length - nNew - nFirst;
  const dueAll = dueList(c, set.dir).length;
  const weak = weakRank(c).filter((w) => w.score < 85);
  const newLeft = newList(c, 100).length;
  const pairs = confusionPairs(st.facets).filter((p) => p.count >= 2).length;
  const ov = overview(st.facets, [], now, st.meta.k);
  const upcoming = Object.values(st.facets).filter((f) => f.reps && f.due > now).sort((a, b) => a.due - b.due);
  const soon = upcoming.length ? upcoming.filter((f) => f.due < upcoming[0].due + 3600_000).length : 0;
  const capHit = newLeft > 0 && newLeftToday(c) === 0;

  return (
    <div>
      <div class="stack"><i /><i />
        <button class="deckbtn" disabled={!smart.length} onClick={() => start({ focus: 'smart' })}>
          <span class="tag">{ov.seen ? 'Your next round' : 'Your first round'}</span>
          <span class="dk">{smart.length || '✓'}</span>
          <span class="dsub">
            {smart.length
              ? [nDue && `${nDue} due`, nFirst && `${nFirst} other way round`, nNew && `${nNew} new`].filter(Boolean).join(' · ')
              : 'All caught up. Nothing is fading.'}
          </span>
          {smart.length ? <span class="go">Start</span> : upcoming[0] && <span class="dsub small">Next: {soon} card{soon > 1 ? 's' : ''} {until(upcoming[0].due, now)}</span>}
        </button>
      </div>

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

      <p class="lbl">Weakest first</p>
      <div class="row">
        {[10, 30, 50].map((s) => (
          <Chip key={s} disabled={!weak.length} onClick={() => start({ focus: 'weak', size: s })}>
            Top {s}{weak.length < s && weak.length ? <small> ({weak.length})</small> : null}
          </Chip>
        ))}
        {pairs > 0 && <Chip onClick={() => start({ focus: 'confusions', size: 20 })}>Mix-ups ({pairs})</Chip>}
      </div>
      {!weak.length && ov.seen > 0 && <p class="muted small">Every card you've seen is strong. Nice.</p>}

      <p class="lbl">New cards {newLeft ? <span class="muted">· {newLeft} left in {String(set.rangeFrom).padStart(2, '0')}–{String(set.rangeTo).padStart(2, '0')}</span> : null}</p>
      <div class="row">
        {[10, 20].map((s) => <Chip key={s} disabled={!newLeft} onClick={() => start({ focus: 'new', size: s })}>+{Math.min(s, newLeft || s)}</Chip>)}
        <Chip disabled={!newLeft} onClick={() => start({ focus: 'new', size: 100 })}>All {newLeft || ''}</Chip>
        <Chip onClick={() => openSheet(<RangeSheet start={start} />)}>Pick a range…</Chip>
      </div>
      {capHit && <p class="muted small">Today's {set.newPerDay} new cards are in. Smart rounds add more tomorrow; the buttons above add more now.</p>}

      {ov.seen > 0 && (
        <div class="status">
          <p>Right now you'd recall about <b>{ov.expectedNow}</b> of your <b>{ov.seen}</b> cards.</p>
          <p class="muted small">{dueAll} due now · {ov.levels.mastered} mastered{ov.levels.new ? ` · ${ov.levels.new} not seen` : ''}</p>
        </div>
      )}

      {weak.length > 0 && (
        <>
          <p class="lbl">Trouble numbers</p>
          <div class="row">{weak.slice(0, 6).map((w) => <Chip key={w.n} onClick={() => openSheet(<CardSheet n={w.n} />)}><b>{w.n}</b> {st.cards[w.n]?.title}</Chip>)}</div>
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
