import { isUnreachable, LineReturn, Logger } from "akanjs/common";

export type OwedRead = ReturnType<typeof owedRead>;

/** A list the page reads by itself: a read given up on is owed until the line is back or the tab is shown. */
export const owedRead = (listName: string, read: () => Promise<void>, isOwed: () => boolean, onReturn?: () => void) => {
  let isStopped = false;
  const run = async () => {
    line.settle();
    try {
      await read();
    } catch (error) {
      Logger.warn(`${listName} could not be read again: ${error instanceof Error ? error.message : error}`);
      if (!isStopped && isUnreachable(error)) line.owe();
    }
  };
  const line = new LineReturn(() => void (isOwed() && (onReturn ?? run)()), { timedAttempts: 0 });
  const stop = () => {
    isStopped = true;
    line.settle();
  };
  return { run, stop };
};
