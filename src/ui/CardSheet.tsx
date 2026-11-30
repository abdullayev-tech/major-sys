/* Card detail: what the app knows about this number, and hand editing. */
import { useState } from 'preact/hooks';
import { cardDiagnoses, cardStats } from '../core/analytics';
import { EDITABLE, swapBackup } from '../core/io';
import { cardKnow } from '../core/memory';
import { S, defaultCards, restoreDefaultCards, saveCard, useStore } from '../core/store';
import type { Card } from '../core/types';
import { CardInfo } from './Session';
import { Emo, LEVEL_NAME, NumTile, closeSheet, openSheet, pic, secs, toast, until } from './shared';
import { startRoundFromOutside } from './roundBus';

const LABEL: Record<string, string> = {
  title: 'Picture', emoji: 'Emoji (one picture you recognise at a glance)', scene: 'Scene (what it does)', link: 'Link (why it means this number)', type: 'Type', risk: 'Confusion risk',
  watch: 'Watch out (how to tell it apart)', backup: 'Backup picture', notes: 'Notes',
};
const DOTS = ['', 'miss', 'hard', 'good', 'easy'];

export function CardSheet({ n, swap: askSwap }: { n: string; swap?: boolean }) {
  const st = useStore();
  const [edit, setEdit] = useState(false);
  const [swap, setSwap] = useState(!!askSwap && !!st.cards[n]?.backup);
  const card = st.cards[n];
  if (!card) return null;
  if (edit) return <EditCard card={card} onDone={() => setEdit(false)} />;
  if (swap) {
    const def = defaultCards().find((c) => c.n === n);
    const next = swapBackup(card, def);
    const reviews = S.reviews.filter((r) => r.n === n && r.ts > (S.resets[n] || 0)).length;
    return (
      <div>
        <h2>Switch {n} to {next.title}?</h2>
        <p class="muted">{card.title} becomes the backup, so you can switch back later. {reviews ? `This card's memory starts again from zero (its ${reviews} answers stay in the log), because a new picture has to be learned fresh.` : ''}</p>
        {!next.link && <p class="muted">Give it a link afterwards: why does {next.title} mean {n}?</p>}
        <button class="btn solid" onClick={async () => {
          await saveCard(next, true);
          setSwap(false);
          toast(`${next.title} is now the picture for ${n}`);
          if (!next.link || !next.emoji) setEdit(true);
        }}>Switch picture</button>
        <button class="btn" onClick={() => setSwap(false)}>Keep {card.title}</button>
      </div>
    );
  }
  const now = Date.now();
  const kn = cardKnow(n, st.facets, now, st.meta.k);
  const stats = cardStats(n, st.facets, now, st.meta.k);
  const diags = cardDiagnoses(n, card, st.facets, now, st.meta.k).filter((d) => d.code !== 'untested' && d.code !== 'new');
  const conf: Record<string, number> = {};
  for (const d of ['n2i', 'i2n']) for (const [x, c] of Object.entries(st.facets[`${n}:${d}`]?.conf || {})) conf[x] = (conf[x] || 0) + c;
  for (const f of Object.values(st.facets)) if (f.n !== n && f.conf?.[n]) conf[f.n] = (conf[f.n] || 0) + f.conf[n];
  const confList = Object.entries(conf).sort((a, b) => b[1] - a[1]).slice(0, 5);

  return (
    <div>
      <div class="dh">
        <NumTile n={n} level={kn.level} size="big" />
        <div>
          <h2><Emo card={card} cls="emo mid" /> {card.title}</h2>
          <p class="scene">{card.scene}</p>
          <p class="lvl">{LEVEL_NAME[kn.level]}{kn.score !== null ? ` · ${kn.score}/100` : ''}</p>
        </div>
      </div>
      <CardInfo card={card} letters={st.settings.letters} />

      {diags.length > 0 && (
        <ul class="diags">{diags.map((d) => <li key={d.code} class={d.tone}>{d.text}</li>)}</ul>
      )}

      {stats.map((x) => x.seen ? (
        <div class="dirstat" key={x.dir}>
          <p class="lbl">{x.dir === 'n2i' ? 'Number → Picture' : 'Picture → Number'}</p>
          <div class="sst">
            <div><b>{Math.round(x.r * 100)}%</b>recall now</div>
            <div><b>{x.typicalMs ? secs(x.typicalMs) : '–'}</b>typical time</div>
            <div><b>{x.ok}/{x.reps}</b>right</div>
            <div><b>{x.s < 1 ? `${Math.round(x.s * 24)} h` : `${Math.round(x.s)} d`}</b>memory holds</div>
            <div><b>{x.instaN ? `${x.instaOk}/${x.instaN}` : '–'}</b>insta</div>
            <div><b>{x.d.toFixed(1)}</b>difficulty</div>
          </div>
          <div class="hist" aria-label="Last answers">{x.recent.map((g, i) => <i key={i} class={DOTS[g]} title={DOTS[g]} />)}<span>next {until(x.due, now)}</span></div>
        </div>
      ) : (
        <p class="muted" key={x.dir}>{x.dir === 'n2i' ? 'Number → Picture' : 'Picture → Number'}: not tested yet.</p>
      ))}

      {confList.length > 0 && (
        <>
          <p class="lbl">Mixed up with</p>
          <div class="row">{confList.map(([x, c]) => <button class="chip" key={x} onClick={() => openSheet(<CardSheet n={x} />)}><b>{x}</b> {pic(st.cards[x])} ×{c}</button>)}</div>
        </>
      )}

      <div class="actions">
        <button class="btn solid" onClick={() => { closeSheet(); startRoundFromOutside({ focus: 'list', cards: [n, ...confList.map(([x]) => x).slice(0, 3)] }); }}>Drill it{confList.length ? ' with its mix-ups' : ''}</button>
        <button class="btn" onClick={() => setEdit(true)}>Edit card</button>
        {card.backup && <button class="btn" onClick={() => setSwap(true)}>Use the backup picture</button>}
      </div>
      <button class="btn" onClick={closeSheet}>Close</button>
    </div>
  );
}

function EditCard({ card, onDone }: { card: Card; onDone: () => void }) {
  const [v, setV] = useState<Card>({ ...card });
  const [reset, setReset] = useState(false);
  const titleChanged = v.title.trim() !== card.title.trim();
  const def = defaultCards().find((c) => c.n === card.n);
  const field = (f: (typeof EDITABLE)[number]) => (
    <label class="field" key={f}>
      <span>{LABEL[f]}</span>
      {f === 'risk' ? (
        <select value={v.risk} onChange={(e) => setV({ ...v, risk: (e.target as HTMLSelectElement).value })}>
          <option value="">None</option><option>Medium</option><option>High</option>
        </select>
      ) : f === 'title' || f === 'type' || f === 'backup' || f === 'emoji' ? (
        <input value={v[f]} onInput={(e) => setV({ ...v, [f]: (e.target as HTMLInputElement).value })} />
      ) : (
        <textarea rows={2} value={v[f]} onInput={(e) => setV({ ...v, [f]: (e.target as HTMLTextAreaElement).value })} />
      )}
    </label>
  );
  return (
    <div>
      <h2>Edit {card.n}</h2>
      {EDITABLE.map(field)}
      {titleChanged && (
        <label class="check"><input type="checkbox" checked={reset} onChange={(e) => setReset((e.target as HTMLInputElement).checked)} />
          <span>New picture: start this card's memory from zero<small>Recommended if the picture is really different. History stays in the log.</small></span></label>
      )}
      <button class="btn solid" onClick={async () => {
        const clean = { ...v };
        for (const f of EDITABLE) clean[f] = (clean[f] || '').trim();
        if ([...clean.emoji].length > 8) { toast('One or two emoji is plenty'); return; }
        if (!clean.title) { toast('The picture needs a name'); return; }
        await saveCard(clean, titleChanged && reset);
        toast('Saved');
        onDone();
      }}>Save</button>
      {def && JSON.stringify(EDITABLE.map((f) => def[f])) !== JSON.stringify(EDITABLE.map((f) => card[f])) && (
        <button class="btn" onClick={async () => { await restoreDefaultCards([card.n]); toast('Back to the original'); onDone(); }}>Restore the original card</button>
      )}
      <button class="btn" onClick={onDone}>Cancel</button>
      <p class="muted small">Last changed {card.updatedAt ? new Date(card.updatedAt).toLocaleString() : 'never'} · {S.reviews.filter((r) => r.n === card.n).length} answers logged</p>
    </div>
  );
}
