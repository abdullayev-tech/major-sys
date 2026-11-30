/* All 100 cards: search, filter, sort, open to see stats or edit. */
import { useState } from 'preact/hooks';
import { cardDiagnoses } from '../core/analytics';
import { cardKnow } from '../core/memory';
import { useStore } from '../core/store';
import { NUMS } from '../core/types';
import { CardSheet } from './CardSheet';
import { Chip, NumTile, openSheet, pic } from './shared';
import { ImportSheet } from './ImportSheet';

type Filter = 'all' | 'weak' | 'slow' | 'mixups' | 'risk' | 'new' | 'edited';
const FILTERS: [Filter, string][] = [['all', 'All'], ['weak', 'Weak'], ['slow', 'Slow'], ['mixups', 'Mix-ups'], ['risk', 'High risk'], ['new', 'Not seen'], ['edited', 'Edited']];

export function Cards() {
  const st = useStore();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<'num' | 'weak'>('num');
  const now = Date.now();
  const rows = NUMS.map((n) => {
    const c = st.cards[n];
    const kn = cardKnow(n, st.facets, now, st.meta.k);
    const dg = cardDiagnoses(n, c, st.facets, now, st.meta.k).map((d) => d.code);
    return { n, c, kn, dg };
  }).filter(({ n, c, kn, dg }) => {
    if (!c) return false;
    if (filter === 'weak' && !(kn.score !== null && kn.score < 70)) return false;
    if (filter === 'slow' && !dg.includes('slow')) return false;
    if (filter === 'mixups' && !dg.includes('confused')) return false;
    if (filter === 'risk' && c.risk !== 'High') return false;
    if (filter === 'new' && kn.level !== 'new') return false;
    if (filter === 'edited' && !c.updatedAt) return false;
    const s = q.trim().toLowerCase();
    return !s || n.includes(s) || `${c.title} ${c.scene} ${c.link} ${c.backup} ${c.watch} ${c.notes} ${c.type}`.toLowerCase().includes(s);
  });
  if (sort === 'weak') rows.sort((a, b) => (a.kn.score ?? 101) - (b.kn.score ?? 101));

  return (
    <div>
      <input class="search" type="search" placeholder="Search a number or word" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} autocomplete="off" />
      <div class="row scrollx">{FILTERS.map(([k, l]) => <Chip key={k} on={filter === k} onClick={() => setFilter(k)}>{l}</Chip>)}</div>
      <div class="listhead">
        <span class="muted small">{rows.length} card{rows.length === 1 ? '' : 's'}</span>
        <button class="link" onClick={() => setSort(sort === 'num' ? 'weak' : 'num')}>Sort: {sort === 'num' ? '00 → 99' : 'weakest first'}</button>
        <button class="link" onClick={() => openSheet(<ImportSheet />)}>Import / edit in bulk</button>
      </div>
      <div class="list">
        {rows.length ? rows.map(({ n, c, kn, dg }) => (
          <button class="item" key={n} onClick={() => openSheet(<CardSheet n={n} />)}>
            <NumTile n={n} level={kn.level} />
            <span class="grow">
              <strong>{pic(c)}</strong>
              <p>{c.link}</p>
            </span>
            <span class="score">{kn.score ?? ''}{dg.includes('leech') ? <em class="flag bad">!</em> : dg.includes('confused') ? <em class="flag">↔</em> : null}</span>
          </button>
        )) : <p class="muted">Nothing matches.</p>}
      </div>
    </div>
  );
}
