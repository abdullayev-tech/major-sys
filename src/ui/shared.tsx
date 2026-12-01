/* Small UI pieces shared by all screens: bottom sheet, toast, segmented control, chips. */
import type { ComponentChildren, VNode } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Level } from '../core/memory';
import type { Card } from '../core/types';

/* ---------- global UI state (sheet + toast) ---------- */
type Listener = () => void;
const ui = { sheet: null as VNode | null, toast: '', toastId: 0 };
const subs = new Set<Listener>();
const emit = () => subs.forEach((l) => l());

export function useUi() {
  const [, set] = useState(0);
  useEffect(() => { const l = () => set((x) => x + 1); subs.add(l); return () => { subs.delete(l); }; }, []);
  return ui;
}
export function openSheet(v: VNode) { ui.sheet = v; emit(); }
export function closeSheet() { ui.sheet = null; emit(); }
export const sheetOpen = () => !!ui.sheet;
export function toast(msg: string, ms = 2200) {
  ui.toast = msg;
  const id = ++ui.toastId;
  emit();
  setTimeout(() => { if (ui.toastId === id) { ui.toast = ''; emit(); } }, ms);
}

/* ---------- Android back button: the top-most handler wins ---------- */
const backStack: (() => boolean)[] = [];
export function useBack(fn: () => boolean, active = true) {
  useEffect(() => {
    if (!active) return;
    backStack.push(fn);
    return () => { const i = backStack.lastIndexOf(fn); if (i >= 0) backStack.splice(i, 1); };
  }, [fn, active]);
}
export function handleBack(): boolean {
  if (ui.sheet) { closeSheet(); return true; }
  for (let i = backStack.length - 1; i >= 0; i--) if (backStack[i]()) return true;
  return false;
}

/* ---------- components ---------- */
export function Sheet() {
  const u = useUi();
  if (!u.sheet) return null;
  return (
    <div class="shade" onClick={(e) => { if (e.target === e.currentTarget) closeSheet(); }}>
      <div class="sheet" role="dialog" aria-modal="true">{u.sheet}</div>
    </div>
  );
}

export function Toast() {
  const u = useUi();
  return u.toast ? <div class="toast" role="status">{u.toast}</div> : null;
}

export function Seg<T extends string | number>({ value, options, onChange, label }: { value: T; options: [T, ComponentChildren][]; onChange: (v: T) => void; label?: string }) {
  return (
    <div class="seg" role="radiogroup" aria-label={label} style={{ gridTemplateColumns: `repeat(${options.length},minmax(0,1fr))` }}>
      {options.map(([v, l]) => (
        <button key={String(v)} role="radio" aria-checked={value === v} class={value === v ? 'on' : ''} onClick={() => onChange(v)}>{l}</button>
      ))}
    </div>
  );
}

export function Chip({ on, onClick, children, disabled }: { on?: boolean; onClick: () => void; children: ComponentChildren; disabled?: boolean }) {
  return <button class={`chip${on ? ' on' : ''}`} onClick={onClick} disabled={disabled}>{children}</button>;
}

export function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <button class="toggle" role="switch" aria-checked={on} onClick={() => onChange(!on)}>
      <span><b>{label}</b>{hint && <small>{hint}</small>}</span>
      <i class={on ? 'on' : ''} />
    </button>
  );
}

export function Stepper({ value, min, max, step, format, onChange, label }: { value: number; min: number; max: number; step: number; format: (v: number) => string; onChange: (v: number) => void; label: string }) {
  const set = (v: number) => onChange(Math.min(max, Math.max(min, Math.round(v / step) * step)));
  return (
    <div class="stepper">
      <span>{label}</span>
      <div>
        <button aria-label={`Less ${label}`} onClick={() => set(value - step)} disabled={value <= min}>−</button>
        <b>{format(value)}</b>
        <button aria-label={`More ${label}`} onClick={() => set(value + step)} disabled={value >= max}>+</button>
      </div>
    </div>
  );
}

export const LEVEL_NAME: Record<Level, string> = { new: 'Not seen', shaky: 'Shaky', learning: 'Learning', solid: 'Solid', mastered: 'Mastered' };

export function NumTile({ n, level, size }: { n: string; level: Level; size?: 'big' }) {
  return <span class={`num lv-${level}${size ? ' ' + size : ''}`}>{n}</span>;
}

export function ago(ts: number, now = Date.now()): string {
  const m = (now - ts) / 60_000;
  if (m < 1) return 'just now';
  if (m < 60) return `${Math.round(m)} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  const d = Math.round(m / 1440);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

export function until(ts: number, now = Date.now()): string {
  const m = (ts - now) / 60_000;
  if (m <= 0) return 'due now';
  if (m < 60) return `in ${Math.ceil(m)} min`;
  if (m < 1440) return `in ${Math.round(m / 60)} h`;
  const d = Math.round(m / 1440);
  if (d < 60) return `in ${d} day${d === 1 ? '' : 's'}`;
  return `in ${Math.round(d / 30)} months`;
}

export function ivShort(days: number): string {
  const m = days * 1440;
  if (m < 60) return `${Math.max(1, Math.round(m))}m`;
  if (m < 1440) return `${Math.round(m / 60)}h`;
  if (days < 45) return `${Math.round(days)}d`;
  if (days < 365) return `${Math.round(days / 30)}mo`;
  return `${(days / 365).toFixed(1)}y`;
}

export const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** The card's emoji, or nothing. */
export function Emo({ card, cls = 'emo' }: { card: Card | undefined; cls?: string }) {
  return card?.emoji ? <span class={cls} aria-hidden="true">{card.emoji}</span> : null;
}
/** "🐙 Octopus" for chips and lists. */
export const pic = (card: Card | undefined) => (card ? `${card.emoji ? card.emoji + ' ' : ''}${card.title}` : '');

/**
 * Taps act on touch-down (no wait for the finger to lift), and each key flashes so a fast
 * thumb can feel every press. Keyboard Enter/Space still works through onClick (detail 0).
 */
export function press(fn: () => void) {
  return {
    onPointerDown: (e: PointerEvent) => {
      if (e.button !== 0) return;
      const el = e.currentTarget as HTMLElement;
      el.classList.remove('hit');
      void el.offsetWidth; // restart the flash
      el.classList.add('hit');
      fn();
    },
    onClick: (e: MouseEvent) => { if (e.detail === 0) fn(); },
  };
}

export interface PadKey { label: ComponentChildren; aria: string; onPress: () => void; cls?: string; disabled?: boolean }

/** Phone-style keypad: 1–9, then ⌫ 0 and one extra key (Don't know / Done). */
export function Keypad({ onDigit, onBack, extra, disabled }: { onDigit: (d: string) => void; onBack: () => void; extra?: PadKey; disabled?: boolean }) {
  return (
    <div class={`keypad${disabled ? ' off' : ''}`}>
      {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} disabled={disabled} {...press(() => onDigit(d))}>{d}</button>)}
      <button class="ghost" aria-label="Delete" disabled={disabled} {...press(onBack)}>⌫</button>
      <button disabled={disabled} {...press(() => onDigit('0'))}>0</button>
      {extra ? <button class={`ghost ${extra.cls || ''}`} aria-label={extra.aria} disabled={disabled || extra.disabled} {...press(extra.onPress)}>{extra.label}</button> : <span />}
    </div>
  );
}

/**
 * A button that appears where the finger already is (after a key acts on touch-down) would get
 * the "click" of that same tap. This keeps such buttons deaf for a moment after they appear.
 */
export function useArmed(key: unknown, ms = 450): () => boolean {
  const t = useRef({ key, at: Date.now() });
  if (t.current.key !== key) t.current = { key, at: Date.now() };
  return () => Date.now() - t.current.at >= ms;
}

export function Icon({ name }: { name: 'learn' | 'numbers' | 'progress' | 'cards' | 'settings' | 'bolt' | 'think' | 'back' }) {
  const p = {
    learn: <><rect x="4" y="3" width="13" height="17" rx="3" /><path d="M8 21h10a2 2 0 0 0 2-2V7" /></>,
    numbers: <path d="M5 9h15M4 15h15M10 3.5 8 20.5M16 3.5l-2 17" />,
    progress: <><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></>,
    cards: <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />,
    settings: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></>,
    bolt: <path d="M13 2 4 14h7l-1 8 9-12h-7z" />,
    think: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    back: <path d="M15 18l-6-6 6-6" />,
  }[name];
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{p}</svg>;
}
