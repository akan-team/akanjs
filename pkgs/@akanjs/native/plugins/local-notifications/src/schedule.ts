// Argument checks and time arithmetic shared by every host. The page normalizes schedule() once
// (normalizeSchedule), so native code only sees epoch milliseconds and never parses dates: an ISO
// string without an offset is local time in JS, and Swift/Kotlin parsers disagree on such forms.

import { invalidArgs } from "../../../packages/core/src/args.ts";
import { drawnButtons } from "../../../packages/core/src/noticeButtons.ts";
import type {
  NotificationButton,
  NotificationButtons,
  NotificationData,
  NotificationPicture,
  Repeat,
} from "./index.ts";

export const REPEATS: readonly Repeat[] = ["minute", "hour", "day", "week"];

/** How much earlier than "one interval from now" a repeating series starts at the latest. */
export const REPEAT_MARGIN = 2000;

/** What schedule() sends to the host: `at` is always the first delivery time in epoch ms. */
export interface ScheduledNotification {
  id: number;
  title: string;
  body: string;
  at: number;
  every?: Repeat;
  channelId?: string;
  /** Each title in one language. */
  buttons?: NotificationButtons;
  group?: string;
  /** The page's small copy as a data: address (picture.ts). In a browser any address. */
  imageUrl?: string;
  sound?: string;
  data?: NotificationData;
}

export interface AskedNotifications {
  notifications: ScheduledNotification[];
  /** Still to be read, by the id of their notification. */
  pictures: ReadonlyMap<number, NotificationPicture>;
}

export function isInt32(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= -2147483648 && (value as number) <= 2147483647;
}

/** A list of notification ids (32-bit integers, the Android notification id range). */
export function checkIds(args: unknown, method: string): number[] {
  const ids = (args as { ids?: unknown } | null | undefined)?.ids;
  if (!Array.isArray(ids) || !ids.every(isInt32))
    throw invalidArgs(`${method}: ids must be an array of 32-bit integers`);
  return ids as number[];
}

/**
 * The same wall-clock time `count` intervals after `at`. day and week keep the local time of day
 * across DST changes (09:00 stays 09:00), like iOS calendar triggers; minute and hour are fixed lengths.
 */
export function addInterval(at: number, every: Repeat, count = 1): number {
  if (every === "minute") return at + count * 60_000;
  if (every === "hour") return at + count * 3_600_000;
  const d = new Date(at);
  const days = (every === "day" ? 1 : 7) * count;
  return new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate() + days,
    d.getHours(),
    d.getMinutes(),
    d.getSeconds(),
    d.getMilliseconds(),
  ).getTime();
}

/** The first occurrence of the series (at, at + 1 interval, ...) that is later than `after`. */
export function nextOccurrence(at: number, every: Repeat, after: number): number {
  if (at > after) return at;
  const step = every === "minute" ? 60_000 : every === "hour" ? 3_600_000 : every === "day" ? 86_400_000 : 604_800_000;
  // Jump close with the nominal length (DST shifts day/week by at most an hour), then walk.
  let k = Math.max(1, Math.floor((after - at) / step));
  while (addInterval(at, every, k - 1) > after && k > 1) k--;
  while (addInterval(at, every, k) <= after) k++;
  return addInterval(at, every, k);
}

/** When a series of this `at` that a host gets now comes first. */
export const seriesStart = (at: number, every: Repeat, now: number): number =>
  // iOS calendar triggers match whole seconds: a series whose time falls in the current second
  // fires right away instead of one interval later (seen on the simulator). Start it a moment early.
  Math.min(nextOccurrence(at, every, now), addInterval(now, every) - REPEAT_MARGIN);

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const STEP: Record<Repeat, number> = { minute: MINUTE, hour: HOUR, day: 24 * HOUR, week: 7 * 24 * HOUR };

/** A repeating series between two deliveries. */
export interface Series {
  /** The next delivery, epoch ms. */
  at: number;
  every: Repeat;
  /**
   * day and week: what the device's clock and calendar show at a delivery, as that reading would be in UTC. The device
   * may be in another zone at the next one, where the same reading is another instant.
   */
  clock?: number;
}

/** What the clock and calendar show at `at` in the device's zone, as that reading in UTC. */
export function clockOf(at: number): number {
  const d = new Date(at);
  return Date.UTC(
    d.getFullYear(),
    d.getMonth(),
    d.getDate(),
    d.getHours(),
    d.getMinutes(),
    d.getSeconds(),
    d.getMilliseconds(),
  );
}

function atClock(clock: number): number {
  const d = new Date(clock);
  return new Date(
    d.getUTCFullYear(),
    d.getUTCMonth(),
    d.getUTCDate(),
    d.getUTCHours(),
    d.getUTCMinutes(),
    d.getUTCSeconds(),
    d.getUTCMilliseconds(),
  ).getTime();
}

/** The series `at` starts, with the clock a day or a week keeps. */
export const seriesFrom = (at: number, every: Repeat): Series =>
  every === "day" || every === "week" ? { at, every, clock: clockOf(at) } : { at, every };

function firstAfter({ at, every, clock }: Series, after: number): number {
  const step = STEP[every];
  if (clock === undefined) return at + (Math.floor((after - at) / step) + 1) * step;
  let reading = clock + Math.floor((clockOf(after) - clock) / step) * step;
  while (atClock(reading) <= after) reading += step;
  return atClock(reading);
}

/** The delivery after the one just made; repeats missed since (a sleep) are skipped. */
export function afterDelivery(series: Series, now: number): number {
  //? The night the clocks go back shows one reading twice, an hour apart: past both, a day's reminder comes once.
  const twice = series.clock === undefined ? 0 : 2 * HOUR;
  return firstAfter(series, Math.max(now, series.at + twice));
}

/** The next delivery as the device's zone and clock are now: `at` itself unless one of them has changed. */
export function stillDue(series: Series, now: number): number {
  const { at, every, clock } = series;
  const inPlace = clock === undefined || (clockOf(at) - clock) % STEP[every] === 0;
  return at > now && inPlace && at - now <= STEP[every] + HOUR ? at : firstAfter(series, now);
}

const MOST_BUTTONS = 3;
/** What the "action" event says of the notification itself. */
const TAP = "tap";

const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

const areDrawn = (buttons: unknown): buttons is NotificationButtons =>
  Array.isArray(buttons) &&
  buttons.length > 0 &&
  buttons.length <= MOST_BUTTONS &&
  buttons.every(
    (button) =>
      isPlainObject(button) &&
      isText(button.id) &&
      button.id !== TAP &&
      isText(button.title) &&
      (button.input === undefined || typeof button.input === "boolean"),
  ) &&
  new Set(buttons.map(({ id }) => id)).size === buttons.length;

const isTitle = (value: unknown): value is NotificationButton["title"] =>
  isText(value) || (isPlainObject(value) && Object.values(value).every(isText));

function drawnFrom(buttons: unknown, index: number, language: string): NotificationButtons {
  const set = Array.isArray(buttons) ? buttons.filter((button) => button !== undefined) : [];
  if (set.every((button) => isPlainObject(button) && isTitle(button.title))) {
    const drawn = drawnButtons(set as NotificationButton[], language).map(({ id, title, input }) => ({
      id,
      title,
      ...(input ? { input } : {}),
    }));
    if (areDrawn(drawn)) return drawn;
  }
  throw invalidArgs(
    `notifications[${index}].buttons must be one to ${MOST_BUTTONS} of { id, title }, each with an id of its own and none "${TAP}"`,
  );
}

//? What a file of `native.sounds` may be called, which on a desktop becomes a part of its path.
const SOUND = /^[a-z][a-z0-9_]{0,39}$/;

const isSound = (value: unknown): value is string => typeof value === "string" && SOUND.test(value);

const isPicture = (value: unknown): value is NotificationPicture =>
  value instanceof Blob || (typeof value === "object" && value !== null && "url" in value && isText(value.url));

function pictureFrom(image: unknown, imageUrl: unknown, index: number): NotificationPicture | null {
  if (image !== undefined && !isPicture(image))
    throw invalidArgs(`notifications[${index}].image must be a Blob or a file with a url`);
  if (imageUrl !== undefined && !isText(imageUrl))
    throw invalidArgs(`notifications[${index}].imageUrl must be the address of a picture`);
  return image ?? (imageUrl === undefined ? null : { url: imageUrl });
}

/** For hosts in JS (web, desktop): the arguments normalizeSchedule produced, checked again at the bridge. */
export function checkScheduled(args: unknown): ScheduledNotification[] {
  const list = (args as { notifications?: unknown } | null | undefined)?.notifications;
  const ok =
    Array.isArray(list) &&
    list.length > 0 &&
    list.every(
      (n) =>
        isPlainObject(n) &&
        isInt32(n.id) &&
        typeof n.title === "string" &&
        typeof n.body === "string" &&
        typeof n.at === "number" &&
        Number.isFinite(n.at) &&
        (n.every === undefined || REPEATS.includes(n.every as Repeat)) &&
        (n.buttons === undefined || areDrawn(n.buttons)) &&
        (n.group === undefined || isText(n.group)) &&
        (n.imageUrl === undefined || isText(n.imageUrl)) &&
        (n.sound === undefined || isSound(n.sound)) &&
        (n.data === undefined || isPlainObject(n.data)),
    );
  if (!ok) throw invalidArgs("schedule: expected the notifications normalizeSchedule() produces");
  return list as ScheduledNotification[];
}

function parseAt(value: unknown, index: number): number {
  if (typeof value === "number" && Number.isFinite(value)) return Math.round(value);
  if (typeof value === "string" && value.trim() !== "") {
    const ms = Date.parse(value);
    if (Number.isFinite(ms)) return ms;
  }
  throw invalidArgs(`notifications[${index}].at must be an ISO 8601 date-time string or epoch milliseconds`);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Checks schedule() arguments and resolves the first delivery time of each notification:
 * - no at, no every: now (shown right away)
 * - at only: that time; a time in the past means now
 * - every only: one interval from now (2 s earlier, see REPEAT_MARGIN)
 * - at + every: at sets the phase (09:00 for a daily reminder) and must be less than one interval
 *   away, because an iOS repeating trigger cannot start later than its next matching time.
 *   A past at continues the series at its next occurrence.
 * Buttons get their titles in `language`. The pictures are still to be read (picture.ts), by the id of their notification.
 */
export function normalizeSchedule(
  args: unknown,
  now: number,
  language = "",
): { notifications: ScheduledNotification[]; pictures: Map<number, NotificationPicture> } {
  const list = (args as { notifications?: unknown } | null | undefined)?.notifications;
  if (!Array.isArray(list) || list.length === 0) throw invalidArgs("schedule: notifications must be a non-empty array");
  const seen = new Set<number>();
  const pictures = new Map<number, NotificationPicture>();
  const notifications = list.map((raw, i): ScheduledNotification => {
    if (!isPlainObject(raw)) throw invalidArgs(`notifications[${i}] must be an object`);
    const { id, title, body, at, every, channelId, buttons, group, image, imageUrl, sound, data } = raw;
    if (!isInt32(id)) throw invalidArgs(`notifications[${i}].id must be a 32-bit integer`);
    if (seen.has(id)) throw invalidArgs(`notifications[${i}].id ${id} is used twice`);
    seen.add(id);
    if (typeof title !== "string" || title.trim() === "")
      throw invalidArgs(`notifications[${i}].title must be a non-empty string`);
    if (body !== undefined && typeof body !== "string") throw invalidArgs(`notifications[${i}].body must be a string`);
    if (every !== undefined && !REPEATS.includes(every as Repeat))
      throw invalidArgs(`notifications[${i}].every must be one of ${REPEATS.join(", ")}`);
    if (channelId !== undefined && (typeof channelId !== "string" || channelId === ""))
      throw invalidArgs(`notifications[${i}].channelId must be a non-empty string`);
    if (group !== undefined && !isText(group))
      throw invalidArgs(`notifications[${i}].group must be a non-empty string`);
    if (sound !== undefined && !isSound(sound))
      throw invalidArgs(`notifications[${i}].sound must name a file of native.sounds without its ".wav"`);
    const picture = pictureFrom(image, imageUrl, i);
    if (picture) pictures.set(id, picture);
    if (data !== undefined) {
      if (!isPlainObject(data)) throw invalidArgs(`notifications[${i}].data must be a plain JSON object`);
      try {
        JSON.stringify(data);
      } catch {
        throw invalidArgs(`notifications[${i}].data must be JSON`);
      }
    }

    let first: number;
    if (every) {
      const repeat = every as Repeat;
      const limit = addInterval(now, repeat);
      const start = at === undefined ? limit : parseAt(at, i);
      if (start > limit) {
        throw invalidArgs(
          `notifications[${i}]: with every "${repeat}", at must be less than one ${repeat} from now (it sets the time of the repeats)`,
        );
      }
      first = seriesStart(start, repeat, now);
    } else {
      first = at === undefined ? now : Math.max(now, parseAt(at, i));
    }

    const out: ScheduledNotification = { id, title, body: body ?? "", at: first };
    if (every) out.every = every as Repeat;
    if (channelId) out.channelId = channelId as string;
    if (buttons !== undefined) out.buttons = drawnFrom(buttons, i, language);
    if (group !== undefined) out.group = group;
    if (sound !== undefined) out.sound = sound;
    if (data) out.data = JSON.parse(JSON.stringify(data)) as NotificationData;
    return out;
  });
  return { notifications, pictures };
}
