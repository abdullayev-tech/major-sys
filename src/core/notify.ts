/*
 * Local reminders, planned from the memory model. No internet needed.
 *
 * Because every card's forgetting curve is known, the app can predict how many
 * cards will be due at any future moment. Each time data changes (or the app
 * goes to the background) the next 7 days of reminders are re-planned:
 *   - your daily times, but only when something is actually due
 *     (skipped if you already studied today and little is due)
 *   - one "wave" ping when many cards fade between reminders, outside quiet hours
 * Taps on reminders are logged, so you can see which reminders work.
 */
import { LocalNotifications } from '@capacitor/local-notifications';
import { native } from './platform';
import { dueCountAt, dueList, newList, type Ctx } from './scheduler';
import { S, ctx, logEvent, nextDailyRep, practicedToday } from './store';
import { streaks, median } from './analytics';
import type { Reminders } from './types';

export interface Planned { id: number; at: number; title: string; body: string; kind: 'daily' | 'wave' | 'new' | 'daily3' }

const ID0 = 1000;
const MAX = 24;

const hm = (s: string): [number, number] => { const [h, m] = s.split(':').map((x) => parseInt(x, 10)); return [h || 0, m || 0]; };
function at(dayOffset: number, time: string, now: number): number {
  const d = new Date(now);
  d.setDate(d.getDate() + dayOffset);
  const [h, m] = hm(time);
  d.setHours(h, m, 0, 0);
  return d.getTime();
}
export function inQuiet(ts: number, r: Reminders): boolean {
  const d = new Date(ts);
  const x = d.getHours() * 60 + d.getMinutes();
  const [fh, fm] = hm(r.quietFrom);
  const [th, tm] = hm(r.quietTo);
  const a = fh * 60 + fm;
  const b = th * 60 + tm;
  return a <= b ? x >= a && x < b : x >= a || x < b;
}
function quietEnd(ts: number, r: Reminders): number {
  let t = ts;
  for (let i = 0; i < 48 && inQuiet(t, r); i++) t += 30 * 60_000;
  return t;
}

export interface DailyRep { at: number; rep: number; total: number; label: string }
export interface PlanOpts { now: number; practicedToday: boolean; streak: number; secPerCard: number; newLeft: boolean; daily?: DailyRep | null }

export function planReminders(c: Ctx, r: Reminders, o: PlanOpts): Planned[] {
  if (!r.enabled) return [];
  const out: Planned[] = [];
  const times = [...new Set(r.times)].filter((t) => /^\d{1,2}:\d{2}$/.test(t)).sort();
  const mins = (n: number) => Math.max(1, Math.round((n * o.secPerCard) / 60));
  const tail = o.streak >= 2 ? ` · ${o.streak}-day streak` : '';
  for (let day = 0; day < 7; day++) {
    let newNudged = false;
    for (const t of times) {
      const when = at(day, t, o.now);
      if (when <= o.now + 60_000) continue;
      const due = dueCountAt(c, when);
      if (day === 0 && o.practicedToday && due < 5) continue;
      if (due === 0) {
        if (r.onlyWhenDue && (!o.newLeft || newNudged)) continue;
        newNudged = true;
        out.push({ id: 0, at: when, kind: 'new', title: 'Nothing is fading', body: `Good moment to learn a few new numbers.${tail}` });
        continue;
      }
      const first = dueList(c, 'mix', when).slice(0, 3).map((d) => d.n).join(' · ');
      out.push({ id: 0, at: when, kind: 'daily', title: `${due} card${due === 1 ? '' : 's'} ready to review`, body: `About ${mins(due)} min. Fading first: ${first}${tail}` });
    }
  }
  if (r.wave) {
    const nowDue = dueCountAt(c, o.now);
    if (nowDue < r.waveSize) {
      for (let t = o.now + 30 * 60_000; t < o.now + 48 * 3600_000; t += 30 * 60_000) {
        if (dueCountAt(c, t) < r.waveSize) continue;
        const w = quietEnd(t, r);
        // only worth a ping if no regular reminder comes soon after (hours don't matter on a scale of days)
        if (!out.some((p) => p.at >= w - 3 * 3600_000 && p.at <= w + 8 * 3600_000)) {
          const due = dueCountAt(c, w);
          out.push({ id: 0, at: w, kind: 'wave', title: `${due} numbers are fading`, body: `Quick Insta round? About ${mins(due)} min.` });
        }
        break;
      }
    }
  }
  // the next Daily 3 rep: the spacing only works if it happens on time
  const d = o.daily;
  if (d && d.at > o.now + 60_000 && !inQuiet(d.at, r)) {
    out.push({ id: 0, at: d.at, kind: 'daily3', title: `Daily 3 · rep ${d.rep} of ${d.total}`, body: `${d.label} · under a minute` });
  }
  return out.sort((a, b) => a.at - b.at).slice(0, MAX).map((p, i) => ({ ...p, id: ID0 + i }));
}

/* ---------------- native side ---------------- */

export async function notificationsAllowed(): Promise<boolean> {
  if (!native) return false;
  const p = await LocalNotifications.checkPermissions();
  return p.display === 'granted';
}

export async function requestNotifications(): Promise<boolean> {
  if (!native) return false;
  let p = await LocalNotifications.checkPermissions();
  if (p.display !== 'granted') p = await LocalNotifications.requestPermissions();
  return p.display === 'granted';
}

let channelMade = false;
async function channel() {
  if (channelMade) return;
  await LocalNotifications.createChannel({ id: 'reminders', name: 'Review reminders', description: 'When your cards are due', importance: 3, vibration: true });
  channelMade = true;
}

function secPerCard(): number {
  const recent = S.reviews.slice(-200).map((r) => Math.min(30_000, r.ratedAt - r.shownAt));
  return recent.length >= 20 ? Math.max(2, median(recent) / 1000 + 1) : 6;
}

export function currentPlan(now = Date.now()): Planned[] {
  const c = ctx(now);
  const newLeft = newList(c, 1).length > 0;
  const rep = nextDailyRep(now);
  const daily = rep && { at: rep.at, rep: rep.rep, total: rep.total, label: rep.cards.map((n) => `${n} ${S.cards[n]?.emoji || ''}`.trim()).join(' · ') };
  return planReminders(c, S.settings.reminders, {
    now, practicedToday: practicedToday(now), streak: streaks(S.reviews, now).streak, secPerCard: secPerCard(), newLeft, daily,
  });
}

let timer: ReturnType<typeof setTimeout> | null = null;
/** Debounced: re-plan after data changes. */
export function syncSoon() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { syncReminders().catch(() => {}); }, 1500);
}

export async function syncReminders(): Promise<Planned[]> {
  if (!native) return [];
  const pending = await LocalNotifications.getPending();
  const ours = pending.notifications.filter((n) => n.id >= ID0 && n.id < ID0 + 100);
  if (ours.length) await LocalNotifications.cancel({ notifications: ours.map((n) => ({ id: n.id })) });
  if (!S.settings.reminders.enabled || !(await notificationsAllowed())) return [];
  await channel();
  const plan = currentPlan();
  if (!plan.length) return plan;
  await LocalNotifications.schedule({
    notifications: plan.map((p) => ({
      id: p.id, title: p.title, body: p.body, channelId: 'reminders', smallIcon: 'ic_stat_notify', iconColor: '#f5b83d',
      schedule: { at: new Date(p.at), allowWhileIdle: true }, isExactNotification: false,
      extra: { kind: p.kind, plannedAt: p.at },
    })),
  });
  return plan;
}

export async function testNotification() {
  if (!(await requestNotifications())) return false;
  await channel();
  await LocalNotifications.schedule({
    notifications: [{ id: 999, title: 'Reminders work', body: 'This is how a review reminder will look.', channelId: 'reminders', smallIcon: 'ic_stat_notify', iconColor: '#f5b83d', schedule: { at: new Date(Date.now() + 5000), allowWhileIdle: true }, isExactNotification: false, extra: { kind: 'test' } }],
  });
  return true;
}

export function listenForTaps(onOpen: (kind: string) => void) {
  if (!native) return;
  LocalNotifications.addListener('localNotificationActionPerformed', (a) => {
    const extra = (a.notification.extra || {}) as { kind?: string; plannedAt?: number };
    logEvent('notif_open', { id: a.notification.id, kind: extra.kind, plannedAt: extra.plannedAt, lateMs: extra.plannedAt ? Date.now() - extra.plannedAt : null });
    onOpen(extra.kind || '');
  });
}
