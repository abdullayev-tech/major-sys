/*
 * Moving to a new version or phone: one file out, one file in.
 * Save everything → (uninstall if Android asks) → install → Restore → everything is back.
 */
import { backupFile, localTime } from '../core/exporter';
import { backupSummary, parseBackup, type Backup } from '../core/io';
import { readFileInput, saveToDocuments, shareFile } from '../core/platform';
import { logEvent, restoreBackup, saveMeta } from '../core/store';
import { closeSheet, openSheet, toast } from './shared';

export type Dest = 'share' | 'docs';

/** Writes the one backup file. Returns false if the user cancelled the share sheet. */
export async function saveEverything(dest: Dest): Promise<boolean> {
  try {
    const f = await backupFile();
    const res = dest === 'docs' ? await saveToDocuments(f.name, f.text) : await shareFile(f.name, f.text, f.mime);
    logEvent('export', { name: f.name, dest, bytes: f.text.length });
    if (res === 'Cancelled') return false;
    await saveMeta({ lastBackupAt: Date.now() });
    toast(res);
    return true;
  } catch (e) {
    toast(`Could not save: ${(e as Error).message || e}`, 4000);
    return false;
  }
}

const n = (x: number, one: string, many = `${one}s`) => `${x} ${x === 1 ? one : many}`;

function Confirm({ b }: { b: Backup }) {
  const s = backupSummary(b);
  const go = async () => {
    closeSheet();
    try {
      await restoreBackup(b);
      openSheet(
        <div>
          <h2>Everything is back ✅</h2>
          <p class="muted">{n(s.reviews, 'answer')}, {n(s.sessions, 'round')}, {n(s.cards, 'card')}, {n(s.drills, 'number drill')}, {n(s.daily, 'Daily 3 day')}, your settings and memory.</p>
          <button class="btn solid" onClick={closeSheet}>Continue</button>
        </div>,
      );
    } catch (e) {
      toast(`Restore failed, nothing was changed: ${(e as Error).message || e}`, 5000);
    }
  };
  return (
    <div>
      <h2>Restore this backup?</h2>
      <p class="muted">Saved {localTime(Date.parse(s.exportedAt)).slice(0, 16) || s.exportedAt} by {s.appVersion}: {n(s.reviews, 'answer')}, {n(s.sessions, 'round')}, {n(s.cards, 'card')}{s.daily ? `, ${n(s.daily, 'Daily 3 day')}` : ''}. Everything on this phone is replaced by it.</p>
      <button class="btn solid" onClick={go}>Restore everything</button>
      <button class="btn" onClick={closeSheet}>Cancel</button>
    </div>
  );
}

/** A button that opens the file picker and restores the chosen backup (with a confirmation). */
export function RestoreButton({ label = 'Restore from a backup file…', solid = false }: { label?: string; solid?: boolean }) {
  const pick = async (e: Event) => {
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    const r = parseBackup(await readFileInput(f));
    if ('error' in r) { toast(r.error, 4500); return; }
    openSheet(<Confirm b={r.backup} />);
  };
  return <label class={`btn filebtn${solid ? ' solid' : ''}`}>{label}<input type="file" onChange={pick} /></label>;
}

/** Learn screen on a fresh install: the first thing to offer is bringing the old data back. */
export function WelcomeBack() {
  return (
    <div class="welcomeback">
      <b>📦 Coming from an older version?</b>
      <p>Pick the backup file you saved and everything comes back: cards, every answer, Daily 3, settings.</p>
      <RestoreButton label="Restore my backup" solid />
    </div>
  );
}

/** Settings → Your data: the three steps, with both buttons. */
export function MoveSteps({ dest }: { dest: Dest }) {
  return (
    <div class="move">
      <b>Moving to a new version or phone</b>
      <ol>
        <li>Save everything to one file. Send it to Telegram or Drive, or keep it in Documents: it must survive uninstalling.</li>
        <li>Install the new version. If Android refuses to update, uninstall the old one first.</li>
        <li>Open the app, tap <i>Restore</i>, pick the file. Done.</li>
      </ol>
      <button class="btn solid" onClick={() => saveEverything(dest)}>1 · Save everything (one file)</button>
      <RestoreButton label="3 · Restore from a backup file…" />
    </div>
  );
}
