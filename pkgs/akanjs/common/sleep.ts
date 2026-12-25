import { maxTimerMs, timerMs } from "./timerMs";

export const sleep = async (ms: number): Promise<unknown> => {
  await new Promise((resolve) => setTimeout(resolve, timerMs(ms)));
  return ms > maxTimerMs ? await sleep(ms - maxTimerMs) : true;
};
