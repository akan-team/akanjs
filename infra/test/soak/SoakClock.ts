interface Pending {
  due: number;
  every: number | null;
  run: () => void;
}

type Timer = ReturnType<typeof setTimeout>;
type TimerFn = (...args: unknown[]) => void;

/**
 * The clock of a process, made to run ahead: what a server keeps for minutes on purpose, such as the rooms a socket may
 * come back to, is let go of within seconds, and what is still held then is held for good.
 */
export class SoakClock {
  static readonly #stepMs = 20_000;
  static readonly #steps = 200;
  static readonly #restMs = 15;
  readonly #setTimeout = globalThis.setTimeout;
  readonly #setInterval = globalThis.setInterval;
  readonly #clearTimeout = globalThis.clearTimeout;
  readonly #performanceNow = performance.now.bind(performance);
  readonly #pending = new Map<Timer, Pending>();
  #aheadMs = 0;

  get timers() {
    return this.#pending.size;
  }

  /** Before any other module loads: one that keeps `Date.now` for itself would stay behind. */
  install() {
    const RealDate = Date;
    const now = () => RealDate.now() + this.#aheadMs;
    const SoakDate = new Proxy(RealDate, {
      construct: (target, args, called) => Reflect.construct(target, args.length ? args : [now()], called),
      apply: () => new RealDate(now()).toString(),
      get: (target, key) => (key === "now" ? now : Reflect.get(target, key)),
    });
    RealDate.prototype.constructor = SoakDate;
    globalThis.Date = SoakDate;
    performance.now = () => this.#performanceNow() + this.#aheadMs;
    this.#installTimers();
    this.#installCron();
  }

  #installTimers() {
    const timers = {
      setTimeout: (fn: TimerFn, ms?: number, ...args: unknown[]) => {
        const timer: Timer = this.#setTimeout(() => {
          this.#pending.delete(timer);
          fn(...args);
        }, ms);
        return this.#hold(timer, ms, null, () => fn(...args));
      },
      setInterval: (fn: TimerFn, ms?: number, ...args: unknown[]) => {
        const timer: Timer = this.#setInterval(() => {
          const pending = this.#pending.get(timer);
          if (pending) pending.due = performance.now() + (ms ?? 0);
          fn(...args);
        }, ms) as unknown as Timer;
        return this.#hold(timer, ms, ms ?? 0, () => fn(...args));
      },
      clearTimeout: (timer: Timer | number | undefined) => this.#clear(timer),
      clearInterval: (timer: Timer | number | undefined) => this.#clear(timer),
    };
    Object.assign(globalThis, timers);
    Bun.sleep = (ms: number | Date) =>
      new Promise<void>((resolve) =>
        setTimeout(resolve, typeof ms === "number" ? ms : ms.getTime() - Date.now()),
      ) as never;
  }

  #installCron() {
    const { parse } = Bun.cron;
    const cron = (expression: string, run: () => unknown, zone?: Bun.CronOptions) => {
      let timer: Timer | undefined;
      const next = () => {
        const at = parse(expression, new Date(), zone);
        if (!at) return;
        timer = setTimeout(async () => {
          await run();
          next();
        }, at.getTime() - Date.now());
      };
      next();
      const job = { cron: expression, stop: () => clearTimeout(timer), ref: () => job, unref: () => job };
      return job;
    };
    Object.assign(Bun, { cron: Object.assign(cron, { parse }) });
  }

  #hold(timer: Timer, ms: number | undefined, every: number | null, run: () => void) {
    this.#pending.set(timer, { due: performance.now() + (ms ?? 0), every, run });
    return timer;
  }

  #clear(timer: Timer | number | undefined) {
    const known = typeof timer === "number" ? [...this.#pending.keys()].find((held) => Number(held) === timer) : timer;
    if (known) this.#pending.delete(known);
    this.#clearTimeout(timer);
  }

  async rest(ms: number) {
    await new Promise((resolve) => this.#setTimeout(resolve, ms));
  }

  /** In steps, so that a timer another one sets is run as well. */
  async run(ms: number) {
    const stepMs = Math.max(SoakClock.#stepMs, ms / SoakClock.#steps);
    for (const end = this.#aheadMs + ms; this.#aheadMs < end; await this.rest(SoakClock.#restMs)) {
      this.#aheadMs = Math.min(end, this.#aheadMs + stepMs);
      const now = performance.now();
      for (const [timer, { due, every, run }] of [...this.#pending]) {
        if (due > now || !this.#pending.has(timer)) continue;
        if (every === null) this.#clear(timer);
        else this.#pending.set(timer, { due: now + every, every, run });
        run();
      }
    }
  }
}
