import { type CallOptions, definePlugin, type Plugin } from "../../../packages/core/src/index.ts";
import { checkDays, checkTimes, checkWrites, keyOf } from "./check.ts";

/** As in `health.read` of the app's config. "workouts" brings their distance along. */
export type HealthType = "steps" | "heartRate" | "weight" | "sleep" | "workouts";

/** What a system adds up for a day. */
export type HealthDailyType = "steps" | "heartRate" | "weight";

/** As in `health.write` of the app's config. */
export type HealthWriteType = "weight" | "workouts";

/** "asleep": the source did not say how deep. "inBed" comes on iOS alone. */
export type SleepStage = "inBed" | "awake" | "asleep" | "light" | "deep" | "rem";

/** What both systems know under one meaning. Everything else is "other". */
export type WorkoutActivity =
  | "running"
  | "walking"
  | "hiking"
  | "cycling"
  | "swimming"
  | "rowing"
  | "elliptical"
  | "stairs"
  | "strength"
  | "hiit"
  | "yoga"
  | "pilates"
  | "dancing"
  | "soccer"
  | "basketball"
  | "tennis"
  | "badminton"
  | "golf"
  | "other";

/** A day of `readDaily`; `day` is an ISO date, "2027-01-14". */
export interface HealthDays {
  steps: { day: string; steps: number };
  heartRate: { day: string; averageBpm: number; minBpm: number; maxBpm: number };
  weight: { day: string; averageKg: number; minKg: number; maxKg: number };
}

interface HealthSample {
  id: string;
  /** Milliseconds, as `Date.now()`. A weight starts and ends at once. */
  start: number;
  end: number;
  /** The app or the device it came from, by its bundle id or package name: two of them may have counted the same thing. */
  source: string;
  /** This app wrote it with `writeSamples`: leave it out where the app adds its own records to these. */
  own: boolean;
  /** The `key` this app wrote it under, null for everything else. */
  key: string | null;
}

/** A sample of `readSamples`. A night is one sleep sample for each stage. */
export interface HealthSamples {
  steps: HealthSample & { steps: number };
  heartRate: HealthSample & { bpm: number };
  weight: HealthSample & { kg: number };
  sleep: HealthSample & { stage: SleepStage };
  /** `meters` is null where no distance was kept, or the person does not share it. */
  workouts: HealthSample & { activity: WorkoutActivity; meters: number | null };
}

/** What `writeSamples` takes. `key` is the app's own name for it, such as the id of its record. */
export interface HealthWrites {
  weight: { key: string; start: number; kg: number };
  /** `meters` for running, walking, hiking, cycling and swimming. */
  workouts: { key: string; start: number; end: number; activity: WorkoutActivity; meters?: number };
}

/** What crosses the bridge: `value` is steps, beats a minute or kilograms, by the type that was asked for. */
export interface RawDay {
  day: string;
  value: number;
  min?: number;
  max?: number;
}

export interface RawSample {
  id: string;
  start: number;
  end: number;
  source: string;
  own: boolean;
  key?: string;
  value?: number;
  stage?: SleepStage;
  activity?: WorkoutActivity;
  meters?: number;
}

export interface RawWrite {
  key: string;
  start: number;
  end: number;
  kg?: number;
  activity?: WorkoutActivity;
  meters?: number;
}

export interface HealthApi {
  requestAccess(): Promise<void>;
  readDaily(options: { type: HealthDailyType; from: string; to: string }): Promise<{ days: RawDay[] }>;
  readSamples(options: {
    type: HealthType;
    from: number;
    to: number;
    limit: number;
  }): Promise<{ samples: RawSample[]; more: boolean }>;
  writeSamples(options: { type: HealthWriteType; samples: RawWrite[] }): Promise<void>;
}

const plugin = definePlugin<HealthApi>("health", {
  methods: ["requestAccess", "readDaily", "readSamples", "writeSamples"],
});

export interface Health extends Omit<Plugin<HealthApi>, "readDaily" | "readSamples" | "writeSamples"> {
  /**
   * Shows the system's question for every type of the app's config it has not asked about yet, and ends when the person
   * is done. It does not say what they chose: iOS keeps a refusal to read from the app, so a read that finds nothing may
   * be a refusal or a person without data.
   */
  requestAccess(options?: CallOptions): Promise<void>;
  /**
   * What the system adds up for each day from `from` to `to`, both included, with the steps of a phone and a watch counted
   * once. A day without data is left out. Days are cut at the midnights of the time zone the device is in now, the ones
   * before a flight too, so their numbers can change after it. 366 days at most.
   */
  readDaily<T extends HealthDailyType>(
    options: { type: T; from: string; to: string },
    call?: CallOptions,
  ): Promise<{ days: HealthDays[T][] }>;
  /**
   * What began from `from` on and before `to`, in milliseconds, the newest first. `limit` is 1,000 unless given, 5,000 at
   * most; `more` says that older ones were left out.
   */
  readSamples<T extends HealthType>(
    options: { type: T; from: number; to: number; limit?: number },
    call?: CallOptions,
  ): Promise<{ samples: HealthSamples[T][]; more: boolean }>;
  /**
   * Writes up to 500. One that this app wrote under the same `key` before is replaced, so a call that failed can be made
   * again as it was. Rejects PERMISSION_DENIED when the person has not allowed it.
   */
  writeSamples<T extends HealthWriteType>(
    options: { type: T; samples: HealthWrites[T][] },
    call?: CallOptions,
  ): Promise<void>;
}

const DAYS: { [T in HealthDailyType]: (day: RawDay) => HealthDays[T] } = {
  steps: ({ day, value }) => ({ day, steps: value }),
  heartRate: ({ day, value, min = value, max = value }) => ({ day, averageBpm: value, minBpm: min, maxBpm: max }),
  weight: ({ day, value, min = value, max = value }) => ({ day, averageKg: value, minKg: min, maxKg: max }),
};

const PARTS: { [T in HealthType]: (sample: RawSample) => Omit<HealthSamples[T], keyof HealthSample> } = {
  steps: ({ value = 0 }) => ({ steps: value }),
  heartRate: ({ value = 0 }) => ({ bpm: value }),
  weight: ({ value = 0 }) => ({ kg: value }),
  sleep: ({ stage = "asleep" }) => ({ stage }),
  workouts: ({ activity = "other", meters = null }) => ({ activity, meters }),
};

/**
 * Steps, heart rate, weight, sleep and workouts of the person who holds the phone: HealthKit on iOS, Health Connect on
 * Android 14 and newer. UNSUPPORTED everywhere else. The page alone gets them; nothing of them is logged or stored.
 */
export const health: Health = {
  ...plugin,
  readDaily: async ({ type, from, to }, call = {}) => {
    checkDays(from, to);
    const { days } = await plugin.readDaily({ type, from, to }, call);
    return { days: days.map((day) => DAYS[type](day)) };
  },
  readSamples: async <T extends HealthType>(
    { type, from, to, limit = 1000 }: { type: T; from: number; to: number; limit?: number },
    call: CallOptions = {},
  ) => {
    checkTimes(from, to, limit);
    const { samples, more } = await plugin.readSamples({ type, from, to, limit }, call);
    return {
      samples: samples.map((sample) => {
        const { id, start, end, source, own } = sample;
        const common: HealthSample = { id, start, end, source, own, key: keyOf(type, own, sample.key) };
        return { ...common, ...PARTS[type](sample) } as HealthSamples[T];
      }),
      more,
    };
  },
  writeSamples: async ({ type, samples }, call = {}) => {
    await plugin.writeSamples({ type, samples: checkWrites(type, samples) }, call);
  },
};
