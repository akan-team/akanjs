import { maxTimerMs } from "./timerMs";

/** A timer of any length, waited for in steps a timer can hold. Its handle stays the same, so clearing it ends it. */
export class LongTimer {
  static every(ms: number, run: () => void): NodeJS.Timeout {
    const span = Math.min(ms, Number.MAX_SAFE_INTEGER);
    const steps = Math.ceil(span / maxTimerMs) || 1;
    let step = 0;
    return setInterval(() => {
      step = (step + 1) % steps;
      if (step === 0) run();
    }, span / steps);
  }

  static after(ms: number, run: () => void): NodeJS.Timeout {
    const timer = LongTimer.every(ms, () => {
      clearInterval(timer);
      run();
    });
    return timer;
  }
}
