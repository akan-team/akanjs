// Desktop: the app's own clock, for as long as it runs. What came due while it did not runs once soon after the start.
import { defineDesktopPlugin } from "../../../packages/desktop/src/plugin.ts";
import { DesktopSchedule, type DesktopScheduleOptions } from "./desktopSchedule.ts";
import type { ScheduleApi } from "./index.ts";

export function createDesktopSchedule(options: Partial<DesktopScheduleOptions> = {}) {
  let schedule: DesktopSchedule | null = null;
  return defineDesktopPlugin<ScheduleApi>({
    id: "schedule",
    setup(ctx) {
      const clock = new DesktopSchedule(ctx, { now: Date.now, startAfter: 10_000, lookEvery: 60_000, ...options });
      schedule = clock;
      clock.open();
      ctx.onQuit(() => clock.close());
    },
    methods: { list: () => ({ schedules: schedule?.list() ?? [] }) },
  });
}

export default createDesktopSchedule();
