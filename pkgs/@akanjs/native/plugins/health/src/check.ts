import { invalidArgs } from "../../../packages/core/src/args.ts";
import type { HealthWriteType, RawWrite, WorkoutActivity } from "./index.ts";

const DAY = 86_400_000;
const LONGEST_RANGE = 366;
const MOST_READ = 5000;
const MOST_WRITTEN = 500;
const LONGEST_KEY = 200;
/** The year 9999. */
const LAST_TIME = 253_402_300_799_000;
const HEAVIEST = 1000;
const FARTHEST = 1_000_000;

/** The activities whose distance both systems keep. */
export const MEASURED: readonly WorkoutActivity[] = ["running", "walking", "hiking", "cycling", "swimming"];

export const ACTIVITIES: readonly WorkoutActivity[] = [
  ...MEASURED,
  "rowing",
  "elliptical",
  "stairs",
  "strength",
  "hiit",
  "yoga",
  "pilates",
  "dancing",
  "soccer",
  "basketball",
  "tennis",
  "badminton",
  "golf",
  "other",
];

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isTime = (value: unknown): value is number => isNumber(value) && value >= 0 && value <= LAST_TIME;

function dayNumber(name: string, value: unknown): number {
  const at =
    typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value) ? Date.parse(`${value}T00:00:00Z`) : Number.NaN;
  if (Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== value)
    throw invalidArgs(`${name} must be a day like "2027-01-14"`);
  return at / DAY;
}

export function checkDays(from: unknown, to: unknown): void {
  const [first, last] = [dayNumber("from", from), dayNumber("to", to)];
  if (last < first) throw invalidArgs("to must not be before from");
  if (last - first >= LONGEST_RANGE) throw invalidArgs(`one call reads ${LONGEST_RANGE} days at most`);
}

export function checkTimes(from: unknown, to: unknown, limit: unknown): void {
  if (!isTime(from) || !isTime(to)) throw invalidArgs("from and to must be times in milliseconds");
  if (to <= from) throw invalidArgs("to must be after from");
  if (!Number.isInteger(limit) || (limit as number) < 1 || (limit as number) > MOST_READ)
    throw invalidArgs(`limit must be a whole number from 1 to ${MOST_READ}`);
}

/** What is wrong is said without the number itself: an error message ends up in logs and crash reports. */
export function checkWrites(type: HealthWriteType, samples: unknown, now = Date.now()): RawWrite[] {
  if (!Array.isArray(samples) || !samples.length || samples.length > MOST_WRITTEN)
    throw invalidArgs(`samples must be a list of 1 to ${MOST_WRITTEN}`);
  const keys = new Set<string>();
  return samples.map((sample: Record<string, unknown> | null, i): RawWrite => {
    const at = `samples[${i}]`;
    const { key, start, end, kg, activity, meters } = sample ?? {};
    if (typeof key !== "string" || !key || key.length > LONGEST_KEY)
      throw invalidArgs(`${at}.key must be the app's own name for it, of 1 to ${LONGEST_KEY} characters`);
    if (keys.has(key)) throw invalidArgs(`${at}.key is there twice`);
    keys.add(key);
    if (!isTime(start) || start > now) throw invalidArgs(`${at}.start must be a time in milliseconds, not to come`);
    if (type === "weight") {
      if (!isNumber(kg) || kg <= 0 || kg > HEAVIEST) throw invalidArgs(`${at}.kg must be a weight in kilograms`);
      return { key: ownKey(type, key), start, end: start, kg };
    }
    if (!isNumber(end) || end <= start || end - start > DAY || end > now)
      throw invalidArgs(`${at}.end must be after its start, within a day and not to come`);
    const known = ACTIVITIES.find((name) => name === activity);
    if (!known) throw invalidArgs(`${at}.activity must be one of ${ACTIVITIES.join(", ")}`);
    if (meters === undefined || meters === null) return { key: ownKey(type, key), start, end, activity: known };
    if (!isNumber(meters) || meters <= 0 || meters > FARTHEST || !MEASURED.includes(known))
      throw invalidArgs(`${at}.meters must be a distance in meters, for ${MEASURED.join(", ")}`);
    return { key: ownKey(type, key), start, end, activity: known, meters };
  });
}

//? HealthKit knows a sample by this name alone, whatever its type is: a weight "12" would take the place of a workout "12".
const ownKey = (type: HealthWriteType, key: string) => `${type}/${key}`;

export const keyOf = (type: string, own: boolean, key: string | null | undefined): string | null =>
  own && key?.startsWith(`${type}/`) ? key.slice(type.length + 1) : null;
