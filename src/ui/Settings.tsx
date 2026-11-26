/* Settings: practice tuning, reminders, letter code, data export / import / backup, how it works. */
import { useEffect, useState } from 'preact/hooks';
import { usualHour } from '../core/analytics';
import { EXPORTS, backupFile, exportFile, localTime, type ExportId } from '../core/exporter';
import { validateBackup } from '../core/io';
import { currentPlan, notificationsAllowed, requestNotifications, syncReminders, testNotification } from '../core/notify';
import { native, readFileInput, saveToDocuments, shareFile, copyText } from '../core/platform';
import { aiPrompt } from '../core/prompt';
import { S, eraseEverything, logEvent, maybeRefit, recompute, resetMemoryAll, restoreBackup, saveMeta, saveSettings, useStore } from '../core/store';
import type { Reminders } from '../core/types';
import { NUMS } from '../core/types';
import { ImportSheet } from './ImportSheet';
import { Chip, Seg, Stepper, Toggle, closeSheet, openSheet, toast } from './shared';

type Dest = 'share' | 'docs';
const getDest = (): Dest => { try { return (localStorage.getItem('exportDest') as Dest) || 'share'; } catch { return 'share'; } };

export function Settings() {
  const st = useStore();
  const set = st.settings;
  const r = set.reminders;
  const [dest, setDestState] = useState<Dest>(getDest());
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const setDest = (d: Dest) => { setDestState(d); try { localStorage.setItem('exportDest', d); } catch { /* fine */ } };
  useEffect(() => { notificationsAllowed().then(setAllowed); }, [r.enabled]);
  const setR = (p: Partial<Reminders>) => saveSettings({ reminders: { ...r, ...p } });
  const plan = currentPlan().slice(0, 5);
  const hour = usualHour(st.reviews);

  const send = async (f: { name: string; text: string; mime: string }) => {
    try {
      const res = dest === 'docs' ? await saveToDocuments(f.name, f.text) : await shareFile(f.name, f.text, f.mime);
      logEvent('export', { name: f.name, dest, bytes: f.text.length });
      if (res !== 'Cancelled') toast(res);
      return res !== 'Cancelled';
    } catch (e) {
      toast(`Could not save: ${(e as Error).message || e}`, 4000);
      return false;
    }
  };
  const exp = async (id: ExportId, fmt: 'csv' | 'json') => send(await exportFile(id, fmt));
  const backup = async () => { if (await send(await backupFile())) saveMeta({ lastBackupAt: Date.now() }); };

  const enableReminders = async (on: boolean) => {
    if (on && native) {
      const ok = await requestNotifications();
      setAllowed(ok);
      if (!ok) { toast('Notifications are blocked for this app in Android settings', 3500); return; }
    }
    await setR({ enabled: on });
    if (native) syncReminders().catch(() => {});
  };

  const restore = async (e: Event) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    (e.target as HTMLInputElement).value = '';
    if (!f) return;
    let data: unknown;
    try { data = JSON.parse(await readFileInput(f)); } catch { toast('That file is not JSON'); return; }
    if (!validateBackup(data)) { toast('That is not a Major 00–99 full backup. To import cards, use Import cards.', 4000); return; }
    const b = data;
    openSheet(
      <div>
        <h2>Restore this backup?</h2>
        <p class="muted">From {b.exportedAt.slice(0, 16).replace('T', ' ')}: {b.tables.reviews.length} answers, {b.tables.cards.length} cards. Everything on this phone is replaced by it.</p>
        <button class="btn danger" onClick={async () => { closeSheet(); await restoreBackup(b); toast('Backup restored'); }}>Replace with backup</button>
        <button class="btn" onClick={closeSheet}>Cancel</button>
      </div>,
    );
  };

  const confirm = (title: string, body: string, label: string, fn: () => Promise<unknown>) => openSheet(
    <div>
      <h2>{title}</h2>
      <p class="muted">{body}</p>
      <button class="btn danger" onClick={async () => { closeSheet(); await fn(); toast('Done'); }}>{label}</button>
      <button class="btn" onClick={closeSheet}>Keep everything</button>
    </div>,
  );

  return (
    <div class="settings">
      <h1>Settings</h1>

      <section>
        <h3>Practice</h3>
        <Stepper label="Insta time limit" value={set.instaMs} min={500} max={10000} step={250} format={(v) => `${(v / 1000).toFixed(2).replace(/0$/, '')} s`} onChange={(v) => saveSettings({ instaMs: v })} />
        <Stepper label="Extra reading time (picture → number)" value={set.readMs} min={0} max={3000} step={250} format={(v) => `+${(v / 1000).toFixed(2).replace(/0$/, '')} s`} onChange={(v) => saveSettings({ readMs: v })} />
        <p class="field-l">Picture → number: answer with</p>
        <Seg label="Answer with" value={set.i2nInput} onChange={(v) => saveSettings({ i2nInput: v })} options={[['keypad', 'Keypad (recall)'], ['choice', '4 choices (easier)']]} />
        <p class="field-l">New cards in a smart round, once due cards are done</p>
        <div class="row">{([[0.25, 'A few'], [0.5, 'Half'], [0.75, 'Most'], [1, 'As many as fit']] as [number, string][]).map(([x, l]) => <Chip key={x} on={set.newShare === x} onClick={() => saveSettings({ newShare: x })}>{l}</Chip>)}</div>
        <p class="muted small">No daily limit. The rest of the round is extra practice on your weakest cards. "+10 / +20 / All" on the Learn screen add new cards any time.</p>
        <p class="field-l">New cards come from</p>
        <div class="range">
          <select value={set.rangeFrom} onChange={(e) => saveSettings({ rangeFrom: +(e.target as HTMLSelectElement).value })}>{NUMS.map((n) => <option key={n} value={+n}>{n}</option>)}</select>
          <span>to</span>
          <select value={set.rangeTo} onChange={(e) => saveSettings({ rangeTo: +(e.target as HTMLSelectElement).value })}>{NUMS.map((n) => <option key={n} value={+n}>{n}</option>)}</select>
          <Seg label="Order" value={set.newOrder} onChange={(v) => saveSettings({ newOrder: v })} options={[['seq', 'In order'], ['random', 'Random']]} />
        </div>
        <p class="field-l">Target recall when a card comes back</p>
        <div class="row">{[0.8, 0.85, 0.9, 0.95].map((x) => <Chip key={x} on={set.retention === x} onClick={() => saveSettings({ retention: x })}>{Math.round(x * 100)}%</Chip>)}</div>
        <p class="muted small">Higher = more reviews, fewer lapses. 90% is the sweet spot for most people.</p>
        <p class="field-l">Longest gap between reviews</p>
        <div class="row">{[90, 180, 365, 730].map((x) => <Chip key={x} on={set.maxIvDays === x} onClick={() => saveSettings({ maxIvDays: x })}>{x < 365 ? `${x / 30} months` : `${x / 365} year${x > 365 ? 's' : ''}`}</Chip>)}</div>
      </section>

      <section>
        <h3>Reminders</h3>
        <Toggle label="Remind me to review" hint="Planned from your memory model, works offline" on={r.enabled} onChange={enableReminders} />
        {r.enabled && native && allowed === false && <button class="btn" onClick={async () => setAllowed(await requestNotifications())}>Allow notifications</button>}
        {r.enabled && (
          <>
            <p class="field-l">At these times</p>
            <div class="times">
              {r.times.map((t, i) => (
                <span key={i} class="time">
                  <input type="time" value={t} onChange={(e) => { const v = (e.target as HTMLInputElement).value; if (v) setR({ times: r.times.map((x, j) => (j === i ? v : x)) }); }} />
                  {r.times.length > 1 && <button aria-label="Remove time" onClick={() => setR({ times: r.times.filter((_, j) => j !== i) })}>×</button>}
                </span>
              ))}
              {r.times.length < 4 && <button class="chip" onClick={() => setR({ times: [...r.times, '13:00'] })}>+ Add time</button>}
            </div>
            {hour !== null && !r.times.some((t) => t.startsWith(String(hour).padStart(2, '0'))) && (
              <p class="muted small">You usually study around {String(hour).padStart(2, '0')}:00. <button class="link" onClick={() => setR({ times: [...r.times.slice(0, 3), `${String(hour).padStart(2, '0')}:00`] })}>Add it</button></p>
            )}
            <Toggle label="Skip when nothing is due" hint="Plus one nudge a day while new cards remain" on={r.onlyWhenDue} onChange={(v) => setR({ onlyWhenDue: v })} />
            <Toggle label="Fading alert" hint={`One extra ping when ${r.waveSize}+ cards fade between reminders`} on={r.wave} onChange={(v) => setR({ wave: v })} />
            {r.wave && <Stepper label="Alert at" value={r.waveSize} min={3} max={40} step={1} format={(v) => `${v} cards`} onChange={(v) => setR({ waveSize: v })} />}
            <div class="range"><span>Quiet from</span><input type="time" value={r.quietFrom} onChange={(e) => setR({ quietFrom: (e.target as HTMLInputElement).value })} /><span>to</span><input type="time" value={r.quietTo} onChange={(e) => setR({ quietTo: (e.target as HTMLInputElement).value })} /></div>
            <p class="field-l">Coming up</p>
            {plan.length ? <ul class="plan">{plan.map((p) => <li key={p.id}><b>{new Date(p.at).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' })}</b> {p.title}</li>)}</ul> : <p class="muted small">Nothing planned for the next 7 days: no cards will be due.</p>}
            {native && <button class="btn" onClick={async () => toast((await testNotification()) ? 'Test reminder in 5 seconds' : 'Notifications are blocked')}>Send a test reminder</button>}
          </>
        )}
      </section>

      <section>
        <h3>Your letter code</h3>
        <p class="muted small">Shown on each card and given to the AI prompt.</p>
        <div class="letters">{set.letters.map((l, d) => (
          <label key={d}><span>{d}</span><input value={l} maxLength={3} onChange={(e) => saveSettings({ letters: set.letters.map((x, j) => (j === d ? (e.target as HTMLInputElement).value.trim().toUpperCase() : x)) })} /></label>
        ))}</div>
      </section>

      <section>
        <h3>Your data</h3>
        <p class="muted small">Everything stays on this phone. Last full backup: {st.meta.lastBackupAt ? localTime(st.meta.lastBackupAt).slice(0, 16) : 'never'}.</p>
        <p class="field-l">Send files to</p>
        <Seg label="Destination" value={dest} onChange={setDest} options={[['share', 'Share… (Drive, Telegram)'], ['docs', 'Documents folder']]} />
        <button class="btn solid" onClick={backup}>Full backup (everything, JSON)</button>
        <div class="exports">
          {EXPORTS.map((x) => (
            <div key={x.id} class="exp">
              <span><b>{x.label}</b><small>{x.desc}</small></span>
              <button class="chip" onClick={() => exp(x.id, 'csv')}>CSV</button>
              <button class="chip" onClick={() => exp(x.id, 'json')}>JSON</button>
            </div>
          ))}
        </div>
        <button class="btn" onClick={() => openSheet(<ImportSheet />)}>Import / patch cards (CSV, JSON, AI)</button>
        <button class="btn" onClick={async () => toast((await copyText(aiPrompt(set.letters, NUMS.map((n) => st.cards[n])))) ? 'AI prompt copied with your cards' : 'Could not copy')}>Copy AI prompt with my cards</button>
        <label class="btn filebtn">Restore a full backup…<input type="file" onChange={restore} /></label>
      </section>

      <section>
        <h3>Memory model</h3>
        <p class="muted small">Personal memory factor <b>{st.meta.k.toFixed(2)}</b>{st.meta.kN ? `, fitted from ${st.meta.kN} reviews after gaps of a day or more` : ' (default until there are 30+ reviews after day-long gaps)'}. 1.00 = average; higher means your memory holds longer.</p>
        <button class="btn" onClick={async () => { const f = await maybeRefit(true); const n = await recompute(); toast(`Re-fitted (k = ${f?.k.toFixed(2)}) and replayed ${n} card histories`); }}>Re-fit and recompute from history</button>
      </section>

      <section>
        <h3>Look and feel</h3>
        <Seg label="Theme" value={set.theme} onChange={(v) => saveSettings({ theme: v })} options={[['system', 'System'], ['light', 'Light'], ['dark', 'Dark']]} />
        <Toggle label="Vibration" on={set.haptics} onChange={(v) => saveSettings({ haptics: v })} />
      </section>

      <section>
        <h3>How it works</h3>
        <div class="about">
          <p><b>Memory.</b> Each number has two skills (number → picture and picture → number). Each has a stability: how many days until your chance of recalling it drops to your target. Successes grow it, misses shrink it. This is FSRS-5, the model modern Anki uses, plus a personal factor fitted to your own forgetting.</p>
          <p><b>Speed.</b> Every tap is timed. Recall time is from the card appearing to your first tap; rating time is from there to the button. A slow "Easy" counts as Good; an instant Easy goes extra far. Insta mode trains the reflex: no tap in time means not known.</p>
          <p><b>Strength score.</b> 40% chance of recall now, 20% chance of recall two weeks from now, 25% speed, 15% recent mistakes. Solid needs memory that holds a week; mastered needs a score of 85+ and three weeks.</p>
          <p><b>Rounds.</b> Fading cards come first, then new cards, then extra practice on your weakest cards, so you can always keep playing. Cards you pressed Easy on instantly go last. A miss comes back a few cards later until you get it; cards you mix up are put side by side. Endless never stops; Sprint is one minute against your best.</p>
          <p><b>Your logs.</b> Every answer is stored with all timings, the button you pressed, the rating the model used and the model state before and after, ready to export.</p>
        </div>
      </section>

      <section>
        <h3>Start over</h3>
        <button class="btn" onClick={() => confirm('Reset memory?', 'Every card goes back to "not seen". Your answer logs stay, so you can still export and analyse them.', 'Reset memory', resetMemoryAll)}>Reset memory, keep logs</button>
        <button class="btn danger" onClick={() => confirm('Erase everything?', 'Cards go back to the originals and every log is deleted. Make a full backup first if you might want it.', 'Erase everything', eraseEverything)}>Erase everything</button>
        <p class="muted small">Version {__APP_VERSION__} · {S.reviews.length} answers stored</p>
      </section>
    </div>
  );
}
