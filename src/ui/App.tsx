import { useCallback, useEffect, useState } from 'preact/hooks';
import { streaks } from '../core/analytics';
import { buildRound, dueList } from '../core/scheduler';
import { S, ctx, useStore } from '../core/store';
import { Cards } from './Cards';
import { Daily } from './Daily';
import { Learn } from './Learn';
import { NumberDrill, type DrillPreset } from './NumberDrill';
import { Progress } from './Progress';
import { Session, type RoundSpec } from './Session';
import { Settings } from './Settings';
import { onDailyRequest, onRoundRequest, type RoundRequest } from './roundBus';
import { Icon, Sheet, Toast, closeSheet, toast, useBack } from './shared';

type Tab = 'learn' | 'progress' | 'cards' | 'settings';
const TABS: [Tab, string, 'learn' | 'progress' | 'cards' | 'settings'][] = [
  ['learn', 'Learn', 'learn'], ['progress', 'Progress', 'progress'], ['cards', 'Cards', 'cards'], ['settings', 'Settings', 'settings'],
];
const EMPTY: Record<string, string> = {
  smart: 'No cards to play',
  weak: 'Play a round first: the weakest list fills as you answer',
  known: 'Play a round first',
  new: 'No new cards left in your range',
  confusions: 'No mix-ups recorded yet',
  list: 'Nothing to drill',
  range: 'That range is empty',
  daily: "Pick today's 3 first",
  dailydeck: "Pick today's 3 first: the deck is built from the last three days' picks",
};

export function App() {
  const st = useStore();
  const [tab, setTab] = useState<Tab>('learn');
  const [round, setRound] = useState<RoundSpec | null>(null);
  const [roundKey, setRoundKey] = useState(0);
  const [numbers, setNumbers] = useState<false | true | DrillPreset>(false);
  const [daily, setDaily] = useState(false);

  const start = useCallback((r: RoundRequest) => {
    const set = S.settings;
    const mode = r.mode ?? 'round';
    const fixed = r.focus === 'list' || r.focus === 'daily' || r.focus === 'dailydeck'; // never swapped for a smart round
    const size = mode === 'round' ? r.size ?? (r.focus === 'list' || r.focus === 'daily' ? 100 : set.roundSize) : 10;
    let focus = r.focus;
    let items = buildRound(ctx(), { focus, size, from: r.from, to: r.to, cards: r.cards });
    if (!items.length && !fixed) { focus = 'smart'; items = buildRound(ctx(), { focus, size }); }
    if (!items.length) { toast(EMPTY[r.focus] || 'Nothing to play'); return; }
    closeSheet();
    setNumbers(false);
    if (r.back !== 'daily') setDaily(false);
    setRound({ focus, items, speed: r.speed ?? set.speed, dir: set.dir, label: focus, size, from: r.from, to: r.to, cards: r.cards, mode, back: r.back });
    setRoundKey((k) => k + 1);
    window.scrollTo(0, 0);
  }, []);
  const openDaily = useCallback(() => { closeSheet(); setRound(null); setNumbers(false); setDaily(true); window.scrollTo(0, 0); }, []);
  useEffect(() => onRoundRequest(start), [start]);
  useEffect(() => onDailyRequest(openDaily), [openDaily]);
  useBack(useCallback(() => { if (tab !== 'learn') { setTab('learn'); return true; } return false; }, [tab]), !round && !numbers && !daily);

  if (!st.ready) return <div class="splash"><span class="dk">00–99</span></div>;
  if (st.error) return <div class="app"><h2>Could not open the database</h2><p class="muted">{st.error}</p></div>;

  const due = dueList(ctx(), 'mix').length;
  const { streak } = streaks(st.reviews, Date.now());
  return (
    <>
      <main class={`app${round || numbers || daily ? ' in-round' : ''}`}>
        {round ? (
          <Session key={roundKey} spec={round} onExit={() => { setRound(null); window.scrollTo(0, 0); }} onAgain={(s) => { setRound(s); setRoundKey((k) => k + 1); }} />
        ) : numbers ? (
          <NumberDrill onExit={() => setNumbers(false)} preset={numbers === true ? undefined : numbers} />
        ) : daily ? (
          <Daily start={start} onExit={() => setDaily(false)} recallNumber={(p) => { setNumbers(p); window.scrollTo(0, 0); }} />
        ) : (
          <>
            <header class="top">
              <div class="brand">00–99<small>Major system trainer</small></div>
              <div class="badges">
                {streak > 0 && <span class="badge" title="Days in a row">{streak}<small>day{streak > 1 ? 's' : ''}</small></span>}
                <span class="badge" title="Cards due now">{due}<small>due</small></span>
              </div>
            </header>
            {tab === 'learn' && <Learn start={start} openNumbers={() => { setNumbers(true); window.scrollTo(0, 0); }} openDaily={openDaily} />}
            {tab === 'progress' && <Progress start={start} />}
            {tab === 'cards' && <Cards />}
            {tab === 'settings' && <Settings />}
          </>
        )}
      </main>
      {!round && !numbers && !daily && (
        <nav class="tabs">
          {TABS.map(([k, l, ic]) => (
            <button key={k} class={tab === k ? 'on' : ''} aria-current={tab === k ? 'page' : undefined} onClick={() => { setTab(k); closeSheet(); window.scrollTo(0, 0); }}>
              <Icon name={ic} />{l}
            </button>
          ))}
        </nav>
      )}
      <Sheet />
      <Toast />
    </>
  );
}
