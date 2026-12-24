import { afterAll, beforeAll, jest } from "bun:test";

/**
 * A clock the file moves itself, from before its other `beforeAll`: timers, frames, `Bun.sleep` and `Date` all follow
 * it. For code that waits inside this process; a socket, a file watcher or a child process runs on the real one.
 */
export const useFakeClock = () => {
  beforeAll(() => void jest.useFakeTimers());
  afterAll(() => void jest.useRealTimers());
};

export const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);

/** Moves the clock a millisecond at a time until `awaited` settles, so it then stands at that moment. */
export const passUntil = async <T>(awaited: Promise<T> | T, limitMs = 60_000): Promise<T> => {
  let isSettled = false;
  const settle = () => {
    isSettled = true;
  };
  void Promise.resolve(awaited).then(settle, settle);
  await pass(0);
  for (let passed = 0; !isSettled; passed++) {
    if (passed >= limitMs) throw new Error(`passUntil: nothing settled in ${limitMs} ms of the fake clock`);
    await pass(1);
  }
  return await awaited;
};
