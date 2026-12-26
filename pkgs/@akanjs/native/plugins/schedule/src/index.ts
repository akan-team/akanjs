import { definePlugin } from "../../../packages/core/src/index.ts";

// The `schedule` handlers of the app's background.ts. Their names and hours are in `_akan/background.json` of the web
// bundle, so an update over the air changes them; the shell reads them at each start and hands every run to the
// background page. iOS has one refresh task for all of them and one that waits for a charger, Android a job for each,
// a desktop its own clock while the app runs.

export interface ScheduleState {
  name: string;
  /** Minutes. */
  every: number;
  /** Waits for a charger, and may take five minutes. */
  charging: boolean;
  /** When it last ran, in milliseconds since 1970. */
  last?: number;
}

export interface ScheduleApi {
  list(): Promise<{ schedules: ScheduleState[] }>;
}

export const schedule = definePlugin<ScheduleApi>("schedule", { methods: ["list"] });
