/* Import / patch cards from CSV or JSON (pasted or from a file), with a preview before anything changes. */
import { useState } from 'preact/hooks';
import { applyChanges, diffCards, parseCards, type Change, type ParseResult } from '../core/io';
import { copyText, readFileInput, shareFile } from '../core/platform';
import { aiPrompt, CSV_TEMPLATE } from '../core/prompt';
import { applyCardChanges, useStore } from '../core/store';
import { NUMS } from '../core/types';
import { Seg, closeSheet, toast } from './shared';

export function ImportSheet() {
  const st = useStore();
  const [text, setText] = useState('');
  const [mode, setMode] = useState<'patch' | 'replace'>('patch');
  const [parsed, setParsed] = useState<ParseResult | null>(null);
  const [reset, setReset] = useState(false);

  const changes: Change[] = parsed ? diffCards(st.cards, parsed.rows, mode) : [];
  const byCard = new Map<string, Change[]>();
  changes.forEach((c) => byCard.set(c.n, [...(byCard.get(c.n) || []), c]));
  const titleChanged = [...new Set(changes.filter((c) => c.field === 'title').map((c) => c.n))];

  const read = (t: string) => { setText(t); setParsed(t.trim() ? parseCards(t) : null); };
  const file = async (e: Event) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (!f) return;
    read(await readFileInput(f));
    (e.target as HTMLInputElement).value = '';
  };
  const apply = async () => {
    const cards = applyChanges(st.cards, changes, Date.now());
    await applyCardChanges(cards, changes, reset ? titleChanged : [], parsed?.format || 'paste');
    toast(`Updated ${cards.length} card${cards.length === 1 ? '' : 's'}`);
    closeSheet();
  };
  const copy = async (withCards: boolean) => {
    const ok = await copyText(aiPrompt(st.settings.letters, withCards ? NUMS.map((n) => st.cards[n]) : undefined));
    toast(ok ? 'Prompt copied. Paste it into any AI chat.' : 'Could not copy');
  };

  return (
    <div>
      <h2>Import or edit cards in bulk</h2>
      <p class="muted">Paste JSON or CSV, or pick a file. Columns: <code>n, title, scene, link, type, risk, watch, backup, notes</code>. Only <code>n</code> is required; other names like number, name, connection also work.</p>

      <p class="lbl">Use an AI to write it</p>
      <div class="row">
        <button class="chip" onClick={() => copy(true)}>Copy prompt + my cards</button>
        <button class="chip" onClick={() => copy(false)}>Copy prompt only</button>
        <button class="chip" onClick={() => shareFile('major99-template.csv', '﻿' + CSV_TEMPLATE, 'text/csv')}>CSV template</button>
      </div>
      <p class="muted small">Ask for what you want ("make 40–49 more vivid", "translate the scenes to Uzbek"), then paste the AI's answer here.</p>

      <textarea class="paste" rows={6} placeholder='[{"n":"07","title":"Nose","scene":"sneezing"}]' value={text} onInput={(e) => read((e.target as HTMLTextAreaElement).value)} />
      <label class="btn filebtn">Choose a file…<input type="file" onChange={file} /></label>

      {parsed && (
        <>
          <p class="lbl">How to apply</p>
          <Seg label="Mode" value={mode} onChange={setMode} options={[['patch', 'Patch: empty keeps old'], ['replace', 'Replace: overwrite all fields']]} />
          {parsed.errors.length > 0 && <ul class="diags">{parsed.errors.slice(0, 8).map((e) => <li class="bad" key={e}>{e}</li>)}{parsed.errors.length > 8 && <li class="bad">…and {parsed.errors.length - 8} more</li>}</ul>}
          <p class="lbl">{changes.length ? `${changes.length} change${changes.length > 1 ? 's' : ''} in ${byCard.size} card${byCard.size > 1 ? 's' : ''}` : `Read ${parsed.rows.length} card${parsed.rows.length === 1 ? '' : 's'}: nothing would change`}</p>
          <div class="diff">
            {[...byCard.entries()].slice(0, 60).map(([n, cs]) => (
              <div key={n}><b>{n}</b>{cs.map((c) => (
                <p key={c.field}><em>{c.field}</em> <s>{c.from || '∅'}</s> → {c.to || '∅'}</p>
              ))}</div>
            ))}
          </div>
          {titleChanged.length > 0 && (
            <label class="check"><input type="checkbox" checked={reset} onChange={(e) => setReset((e.target as HTMLInputElement).checked)} />
              <span>Reset memory for the {titleChanged.length} card{titleChanged.length > 1 ? 's' : ''} with a new picture<small>{titleChanged.join(', ')}. Leave off for small fixes.</small></span></label>
          )}
          <button class="btn solid" disabled={!changes.length} onClick={apply}>Apply {changes.length || ''} change{changes.length === 1 ? '' : 's'}</button>
        </>
      )}
      <button class="btn" onClick={closeSheet}>Close</button>
    </div>
  );
}
