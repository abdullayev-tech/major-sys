/* Thin wrappers over native features, with browser fallbacks so the app also runs in a desktop browser. */
import { Capacitor } from '@capacitor/core';
import { Clipboard } from '@capacitor/clipboard';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { Share } from '@capacitor/share';

export const native = Capacitor.isNativePlatform();

let hapticsOn = true;
export const setHaptics = (on: boolean) => { hapticsOn = on; };

export function tap() {
  if (native && hapticsOn) Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
}
export function buzz(kind: 'ok' | 'bad' | 'warn') {
  if (!native || !hapticsOn) return;
  const type = kind === 'ok' ? NotificationType.Success : kind === 'bad' ? NotificationType.Error : NotificationType.Warning;
  Haptics.notification({ type }).catch(() => {});
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (native) await Clipboard.write({ string: text });
    else await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Opens the Android share sheet (Drive, Telegram, Files...). In a browser: downloads. */
export async function shareFile(name: string, text: string, mime: string): Promise<string> {
  if (!native) {
    const url = URL.createObjectURL(new Blob([text], { type: mime }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return 'Downloaded';
  }
  const r = await Filesystem.writeFile({ path: name, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 });
  try {
    await Share.share({ title: name, files: [r.uri], dialogTitle: 'Save or send ' + name });
    return 'Shared';
  } catch (e) {
    if (/cancel/i.test(String((e as Error)?.message || e))) return 'Cancelled';
    throw e;
  }
}

/** Writes into the phone's public Documents/Major99 folder (Android 11+; Android 10 via legacy storage). */
export async function saveToDocuments(name: string, text: string): Promise<string> {
  if (!native) return shareFile(name, text, 'application/octet-stream');
  try {
    const p = await Filesystem.checkPermissions();
    if (p.publicStorage !== 'granted') await Filesystem.requestPermissions();
  } catch { /* not needed on newer Android */ }
  await Filesystem.writeFile({ path: `Major99/${name}`, data: text, directory: Directory.Documents, encoding: Encoding.UTF8, recursive: true });
  return `Saved to Documents/Major99/${name}`;
}

export function readFileInput(file: File): Promise<string> {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result || ''));
    fr.onerror = () => rej(fr.error);
    fr.readAsText(file);
  });
}
