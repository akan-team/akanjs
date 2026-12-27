// A page's calls about notifications, in the order it made them. Two things would mix them up: a picture that takes its time,
// and hosts that take the next call while a schedule() still asks the system something (iOS and the desktops).
import type { Plugin } from "../../../packages/core/src/index.ts";
import type { LocalNotificationsApi, LocalNotificationsNativeEvents, NotificationPicture } from "./index.ts";
import { smallPicture } from "./picture.ts";
import {
  type AskedNotifications,
  nextOccurrence,
  REPEAT_MARGIN,
  type ScheduledNotification,
  seriesStart,
} from "./schedule.ts";

type Host = Pick<Plugin<LocalNotificationsApi, LocalNotificationsNativeEvents>, "schedule" | "getPending">;

interface Reading {
  /** The host has the notification only once its picture is read: it is for right now, and would come a second time with it. */
  isAwaited: boolean;
}

/** What is left at least before a notification's time to give it its picture, or it might come with and without. */
const SPARE_MS = 1_000;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class NotificationCalls {
  readonly #host: Host;
  /** Of each id whose picture is being read, the newest schedule(). Another call for the id takes it out. */
  readonly #reading = new Map<number, Reading>();
  /** Until the host has answered every schedule() so far. */
  #answered: Promise<void> | null = null;

  constructor(host: Host) {
    this.#host = host;
  }

  after<R>(call: () => Promise<R>): Promise<R> {
    return this.#answered ? this.#answered.then(call) : call();
  }

  /** The host gets everything at once, and a notification for later a second time with its picture once that is read. */
  async schedule({ notifications, pictures }: AskedNotifications): Promise<{ ids: number[] }> {
    this.cancelled(notifications.map(({ id }) => id));
    if (!pictures.size) return await this.#inTurn(() => this.#host.schedule({ notifications }));
    const readings = new Map<number, Reading>();
    for (const { id, at, every } of notifications)
      if (pictures.has(id)) readings.set(id, { isAwaited: !every && at - Date.now() < SPARE_MS });
    for (const [id, reading] of readings) this.#reading.set(id, reading);
    try {
      const atOnce = notifications.filter(({ id }) => !readings.get(id)?.isAwaited);
      if (atOnce.length) await this.#inTurn(() => this.#host.schedule({ notifications: atOnce }));
      await Promise.all(
        notifications.map(async (notification) => {
          const [picture, reading] = [pictures.get(notification.id), readings.get(notification.id)];
          if (picture && reading) await this.#withPicture(notification, picture, reading);
        }),
      );
    } finally {
      for (const [id, reading] of readings) if (this.#isNewest(id, reading)) this.#reading.delete(id);
    }
    return { ids: notifications.map(({ id }) => id) };
  }

  cancelled(ids: number[]): void {
    for (const id of ids) this.#reading.delete(id);
  }

  /** Those shown are taken away, of these ids or all: one for right now counts as shown. */
  cleared(ids?: number[]): void {
    for (const [id, { isAwaited }] of this.#reading)
      if (isAwaited && (!ids || ids.includes(id))) this.#reading.delete(id);
  }

  #inTurn<R>(call: () => Promise<R>): Promise<R> {
    const answer = this.after(call);
    const answered: Promise<void> = answer
      .then(
        () => {},
        () => {},
      )
      .then(() => {
        if (this.#answered === answered) this.#answered = null;
      });
    this.#answered = answered;
    return answer;
  }

  #isNewest = (id: number, reading: Reading) => this.#reading.get(id) === reading;

  async #withPicture(
    notification: ScheduledNotification,
    picture: NotificationPicture,
    reading: Reading,
  ): Promise<void> {
    const { id, every } = notification;
    const without = (reason: unknown) =>
      console.warn(`[akan-native] local-notifications: ${id} is shown without its picture`, reason);
    const imageUrl = await smallPicture(picture).catch(without);
    if (reading.isAwaited) {
      await this.#inTurn(async () => {
        if (!this.#isNewest(id, reading)) return;
        await this.#host.schedule({ notifications: [{ ...notification, ...(imageUrl ? { imageUrl } : {}) }] });
      });
      return;
    }
    if (!imageUrl) return;
    const next = () => (every ? seriesStart(notification.at, every, Date.now()) : notification.at);
    if (every) {
      //? Right after a delivery seriesStart would move the series a little, so that moment passes first.
      const due = nextOccurrence(notification.at, every, Date.now() - REPEAT_MARGIN);
      if (due - Date.now() < SPARE_MS) await wait(due + REPEAT_MARGIN - Date.now());
    }
    await this.#inTurn(async () => {
      //? Another window may have cancelled it, which this page does not hear.
      const { notifications } = await this.#host.getPending();
      if (!this.#isNewest(id, reading)) return;
      const at = next();
      if (at - Date.now() < SPARE_MS) return without("its time came first");
      if (!notifications.some((pending) => pending.id === id)) return;
      await this.#host.schedule({ notifications: [{ ...notification, at, imageUrl }] });
    }).catch(without);
  }
}
