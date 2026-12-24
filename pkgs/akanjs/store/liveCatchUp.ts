import { isUnreachable, LineReturn, Logger } from "akanjs/common";

/** Reads a list whose events were missed; a read given up on is owed until the line is back or the tab is shown. */
export const liveCatchUp = (listName: string, read: () => Promise<void>, isStale: () => boolean) => {
  let isStopped = false;
  const run = async () => {
    line.settle();
    try {
      await read();
    } catch (error) {
      const reason = error instanceof Error ? error.message : error;
      Logger.warn(`${listName} could not be read again after a reconnect: ${reason}`);
      if (!isStopped && isUnreachable(error)) line.owe();
    }
  };
  const line = new LineReturn(() => void (isStale() && run()), { timedAttempts: 0 });
  const stop = () => {
    isStopped = true;
    line.settle();
  };
  return { run, stop };
};
