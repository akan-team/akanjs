// In-process scheduling for hosts without an OS scheduler (web page, desktop Worker): timers that
// live as long as the page or the app. Pure TypeScript with an injectable clock, so it is unit tested.

import type { PendingNotification } from "./index.ts";
import { afterDelivery, type ScheduledNotification, seriesFrom, stillDue } from "./schedule.ts";

/** setTimeout clamps delays above 2^31-1 ms (about 24.8 days) to 0: wait in steps instead. */
const MAX_DELAY = 2_147_483_647;
/** No browser tells a page that the device changed its time zone, so a day or a week is waited for in steps of this. */
const ZONE_CHECK = 60_000;

export interface TimerHost {
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  /** Shows the notification. Called for every delivery, repeats included. */
  show(notification: ScheduledNotification): void;
}

export const systemTimers = {
  now: () => Date.now(),
  setTimer: (fn: () => void, ms: number) => setTimeout(fn, ms),
  clearTimer: (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export class NotificationTimers {
  private readonly pending = new Map<number, { notification: ScheduledNotification; clock?: number; timer: unknown }>();

  constructor(private readonly host: TimerHost) {}

  /** Same id again replaces the earlier one. Due notifications are shown right away. */
  schedule(notifications: ScheduledNotification[]): number[] {
    for (const n of notifications) {
      this.cancel([n.id]);
      if (!n.every && n.at <= this.host.now()) this.host.show(n);
      else this.arm({ ...n }, n.every && seriesFrom(n.at, n.every).clock);
    }
    return notifications.map((n) => n.id);
  }

  cancel(ids: number[]): void {
    for (const id of ids) {
      const entry = this.pending.get(id);
      if (!entry) continue;
      this.host.clearTimer(entry.timer);
      this.pending.delete(id);
    }
  }

  list(): PendingNotification[] {
    return [...this.pending.values()]
      .map(({ notification: { imageUrl, ...pending } }) => pending)
      .sort((a, b) => a.at - b.at);
  }

  private arm(n: ScheduledNotification, clock?: number): void {
    const step = clock === undefined ? MAX_DELAY : ZONE_CHECK;
    const delay = Math.min(step, Math.max(0, n.at - this.host.now()));
    const timer = this.host.setTimer(() => this.fire(n), delay);
    this.pending.set(n.id, { notification: n, timer, ...(clock === undefined ? {} : { clock }) });
  }

  private fire(n: ScheduledNotification): void {
    const entry = this.pending.get(n.id);
    if (entry?.notification !== n) return; // cancelled or replaced meanwhile
    const { clock } = entry;
    const now = this.host.now();
    if (n.at > now) {
      // A long wait in steps, or the clock moved back.
      this.arm(n.every ? { ...n, at: stillDue({ at: n.at, every: n.every, clock }, now) } : n, clock);
      return;
    }
    this.host.show(n);
    if (!n.every) {
      this.pending.delete(n.id);
      return;
    }
    // After a sleep, skip the missed repeats instead of showing them all.
    this.arm({ ...n, at: afterDelivery({ at: n.at, every: n.every, clock }, now) }, clock);
  }
}
