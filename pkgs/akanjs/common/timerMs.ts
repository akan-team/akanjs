/** The longest a timer waits, 24.8 days: one set for longer, `Infinity` included, fires after a millisecond instead. */
export const maxTimerMs = 2 ** 31 - 1;

export const timerMs = (ms: number) => Math.min(ms, maxTimerMs);
