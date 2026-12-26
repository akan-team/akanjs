import { setSystemTime } from "bun:test";

//? A budget counts by the clock's own minutes: calls that cross into the next one begin a new count and are never refused.
export const inOneMoment = async (act: () => Promise<void>) => {
  setSystemTime(new Date());
  await act().finally(() => setSystemTime());
};
