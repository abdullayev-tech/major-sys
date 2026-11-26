import { useCallback, useEffect, useState } from 'preact/hooks';
import { streaks } from '../core/analytics';
import { buildRound, dueList } from '../core/scheduler';
import { S, ctx, useStore } from '../core/store';
import { Cards } from './Cards';
import { Learn } from './Learn';
import { Progress } from './Progress';
import { Session, type RoundSpec } from './Session';
import { Settings } from './Settings';
import { onRoundRequest, type RoundRequest } from './roundBus';
import { Icon, Sheet, Toast, closeSheet, toast, useBack } from './shared';

type Tab = 'learn' | 'progress' | 'cards' | 'settings';
const TABS: [Tab, string, 'learn' | 'progress' | 'cards' | 'settings'][] = [
  ['learn', 'Learn', 'learn'], ['progress', 'Progress', 'progress'], ['cards', 'Cards', 'cards'], ['settings', 'Settings', 'settings'],
];
const EMPTY: Record<string, string> = {
  smart: 'All caught up: nothing is fading right now',
  weak: 'No weak cards: everything you have seen is strong',
  new: 'No new cards left in your range',
  confusions: 'No mix-ups recorded yet',
  list: 'Nothing to drill',
  range: 'That range is empty',
};

export function App() {
  const st = useStore();
  const [tab, setTab] = useState<Tab>('learn');
  const [round, setRound] = useState<RoundSpec | null>(null);
  const [roundKey, setRoundKey] = useState(0);

  const start = useCallback((r: RoundRequest) => {
    const set = S.settings;
    const size = r.size ?? (r.focus === 'list' ? 100 : set.roundSize);
    const items = buildRound(ctx(), { focus: r.focus, size, from: r.from, to: r.to, cards: r.cards });
    if (!items.length) { toast(EMPTY[r.focus] || 'Nothing to play'); return; }
    closeSheet();
    setRound({ focus: r.focus, items, speed: r.speed ?? set.speed, dir: set.dir, label: r.focus, size, from: r.from, to: r.to, cards: r.cards });
    setRoundKey((k) => k + 1);
    window.scrollTo(0, 0);
  }, []);
  useEffect(() => onRoundRequest(start), [start]);
  useBack(useCallback(() => { if (tab !== 'learn') { setTab('learn'); return true; } return false; }, [tab]), !round);

  if (!st.ready) return <div class="splash"><span class="dk">00–99</span></div>;
  if (st.error) return <div class="app"><h2>Could not open the database</h2><p class="muted">{st.error}</p></div>;

  const due = dueList(ctx(), 'mix').length;
  const { streak } = streaks(st.reviews, Date.now());
  return (
    <>
      <main class={`app${round ? ' in-round' : ''}`}>
        {round ? (
          <Session key={roundKey} spec={round} onExit={() => setRound(null)} onAgain={(s) => { setRound(s); setRoundKey((k) => k + 1); }} />
        ) : (
          <>
            <header class="top">
              <div class="brand">00–99<small>Major system trainer</small></div>
              <div class="badges">
                {streak > 0 && <span class="badge" title="Days in a row">{streak}<small>day{streak > 1 ? 's' : ''}</small></span>}
                <span class="badge" title="Cards due now">{due}<small>due</small></span>
              </div>
            </header>
            {tab === 'learn' && <Learn start={start} />}
            {tab === 'progress' && <Progress start={start} />}
            {tab === 'cards' && <Cards />}
            {tab === 'settings' && <Settings />}
          </>
        )}
      </main>
      {!round && (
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
