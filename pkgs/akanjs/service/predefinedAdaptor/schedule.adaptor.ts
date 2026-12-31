import { hostname } from "node:os";
import { dayjs, TimeZoneError } from "akanjs/base";
import { LongTimer } from "../../common/longTimer";
import { adapt } from "../adapt";
import { DatabaseUnavailableError } from "../databaseUnavailableError";
import { outsideCallers } from "../outsideCallers";
import { ServerHold } from "../serverHold";
import { ServerWake } from "../serverWake";
import { CacheAdaptorRole } from "./role.adaptor";

/** The scheduler's own job handle, so the cron backend stays behind this interface. `Bun.cron` satisfies it. */
export interface AkanCronJob {
  readonly cron: string;
  stop(): void;
}

/**
 * What a cron asks of a host that stopped its server idle. Unset, the host starts the server again for the next tick;
 * `false`, the job runs only while the server is up; a function names when the job next has work, `null` for none,
 * and the server is started for the first tick at or after it.
 */
export type CronWake = false | (() => Promise<Date | null> | Date | null);

interface WakingCron {
  cron: string;
  zone: Bun.CronOptions;
  wake?: CronWake;
}

export interface ScheduleAdaptor {
  getCron(key: string): AkanCronJob | undefined;
  registerCron(
    key: string,
    cronStr: string,
    callback: () => Promise<void>,
    option?: { lock?: boolean; wake?: CronWake; timeZone?: string },
  ): AkanCronJob;
  unregisterCron(key: string): void;
  getInterval(key: string): NodeJS.Timeout | undefined;
  registerInterval(
    key: string,
    scheduleTime: number,
    callback: () => Promise<void>,
    option?: { lock?: boolean },
  ): NodeJS.Timeout;
  unregisterInterval(key: string): void;
  getTimeout(key: string): NodeJS.Timeout | undefined;
  registerTimeout(
    key: string,
    timeout: number,
    callback: () => Promise<void>,
    option?: { lock?: boolean },
  ): NodeJS.Timeout;
  unregisterTimeout(key: string): void;
  getInit(key: string): (() => Promise<void>) | undefined;
  registerInit(key: string, callback: () => Promise<void>, option?: { once?: boolean }): void;
  unregisterInit(key: string): void;
  _runInit(): Promise<void>;
  /** Starts no further cron, interval or timeout; one that runs goes on. The first step of a stop. */
  halt?(): void;
  getDestroy(key: string): (() => Promise<void>) | undefined;
  registerDestroy(key: string, callback: () => Promise<void>): void;
  unregisterDestroy(key: string): void;
  _runDestroy(): Promise<void>;
}

export class Scheduler
  extends adapt("scheduler", ({ plug }) => ({
    cache: plug(CacheAdaptorRole),
  }))
  implements ScheduleAdaptor
{
  //* A lease in the shared cache lets one instance run a cron tick, interval period or `once` init as others skip it;
  //* `lockMap` still keeps a job from overlapping itself inside one process.
  static readonly #topic = "akan:schedule";
  static readonly #minuteMs = 60_000;
  static readonly #runningLeaseMs = 30_000;
  //? A process that stands still renews nothing, so a lease of 100 ms let a second instance run the job after 70 ms.
  static readonly #shortestLeaseMs = 5_000;
  static readonly #retryMs = 1_000;
  readonly #owner = `${hostname()}-${process.pid}-${Bun.randomUUIDv7()}`;
  readonly lockMap = new Map<string, boolean>();
  readonly #overdue = new Set<string>();
  readonly cronMap = new Map<string, AkanCronJob>();
  readonly #wakes = new Map<string, WakingCron>();
  #unwatchWake: (() => void) | null = null;
  #destroyed = false;
  readonly intervalMap = new Map<string, NodeJS.Timeout>();
  readonly timeoutMap = new Map<string, NodeJS.Timeout>();
  readonly initMap = new Map<string, () => Promise<void>>();
  readonly destroyMap = new Map<string, () => Promise<void>>();
  getCron(key: string) {
    return this.cronMap.get(key);
  }
  registerCron(
    key: string,
    cronStr: string,
    callback: () => Promise<void>,
    { lock = true, wake, timeZone }: { lock?: boolean; wake?: CronWake; timeZone?: string } = {},
  ) {
    const zone = Scheduler.#zoneOf(key, timeZone);
    // Bun.cron schedules the next fire only after the callback settles, so `lock: false` cannot be honoured.
    if (!lock) this.logger.warn(`Schedule ${key} requested lock:false, but Bun.cron never overlaps a job`);
    const onTick = async () => {
      if (this.lockMap.get(key) && lock) {
        this.logger.warn(`Schedule ${key} is locked, skipped`);
        return;
      }
      try {
        this.lockMap.set(key, true);
        // Bun.cron fires on minute boundaries, so rounding names the same tick on instances whose clocks disagree.
        const tick = Math.round(Date.now() / Scheduler.#minuteMs) * Scheduler.#minuteMs;
        const expiresAt = tick + 10 * Scheduler.#minuteMs;
        const nextTick = Bun.cron.parse(cronStr, new Date(tick), zone)?.getTime() ?? null;
        const until = Math.min(expiresAt, nextTick ?? expiresAt) - Scheduler.#retryMs;
        //? An owner of its own: this process is refused a tick it already ran, as a clock set back asks for twice.
        const owner = `${this.#owner}-${Bun.randomUUIDv7()}`;
        if (!(await this.#acquire(`cron:${key}@${tick}`, () => expiresAt - Date.now(), { until, owner }))) return;
        const now = Date.now();
        this.logger.debug(`Schedule ${key} started`);
        const hold = { release: true, until };
        const run = async () => await this.#watched(key, nextTick, callback);
        const ran = await this.#holding(`cron:${key}`, Scheduler.#runningLeaseMs, hold, run);
        if (!ran) this.logger.warn(`Schedule ${key} is still running on another instance, skipped`);
        else this.logger.debug(`Schedule ${key} finished ${Date.now() - now}ms`);
      } catch (e) {
        this.logger.error(`Schedule ${key} error: ${Scheduler.#described(e)}`);
      } finally {
        this.lockMap.delete(key);
      }
    };
    const cron = outsideCallers(() => Bun.cron(cronStr, onTick, zone));
    this.cronMap.set(key, cron);
    this.#wakes.set(key, { cron: cronStr, zone, wake });
    this.#unwatchWake ??= ServerWake.watch(() => this.nextWakeAt());
    return cron;
  }
  //? `Bun.cron` refuses a zone as well, and says neither which job named it nor by which code to tell that error.
  static #zoneOf(key: string, timeZone: string | undefined): Bun.CronOptions {
    const zone = { tz: timeZone };
    try {
      Bun.cron.parse("* * * * *", new Date(), zone);
    } catch (cause) {
      const why = `Schedule ${key}: "${timeZone}" is not a time zone: name one as "Asia/Seoul"`;
      throw new TimeZoneError("unknownTimeZone", why, { cause });
    }
    return zone;
  }
  unregisterCron(key: string) {
    const cron = this.cronMap.get(key);
    if (cron) cron.stop();
    this.cronMap.delete(key);
    this.#wakes.delete(key);
    this.lockMap.delete(key);
  }
  async nextWakeAt(): Promise<number | null> {
    const times = await Promise.all([...this.#wakes].map(([key, job]) => this.#wakeOf(key, job)));
    const known = times.filter((time): time is number => time !== null);
    return known.length ? Math.min(...known) : null;
  }
  async #wakeOf(key: string, { cron, zone, wake }: WakingCron): Promise<number | null> {
    if (wake === false) return null;
    let after = Date.now();
    if (wake) {
      try {
        const due = await wake();
        if (!due) return null;
        //? `Bun.cron.parse` names the first tick strictly after its date, and a job due on a tick runs on that one.
        after = Math.max(after, due.getTime() - 1);
      } catch (e) {
        this.logger.warn(`Schedule ${key} could not name its next run, so its next tick stands in: ${e}`);
      }
    }
    return Bun.cron.parse(cron, new Date(after), zone)?.getTime() ?? null;
  }
  getInterval(key: string) {
    return this.intervalMap.get(key);
  }
  registerInterval(
    key: string,
    scheduleTime: number,
    callback: () => Promise<void>,
    { lock = true }: { lock?: boolean } = {},
  ) {
    const onPeriod = async () => {
      if (this.lockMap.get(key) && lock) {
        if (!this.#overdue.has(key)) this.#warnOverdue(`interval ${key}`);
        this.#overdue.add(key);
        return;
      }
      try {
        this.lockMap.set(key, true);
        const now = Date.now();
        // Held for a period and kept, so the next run anywhere is a period later; a locked job renews it while running.
        const hold = { release: false, renew: lock, until: now + scheduleTime - Scheduler.#retryMs };
        const ran = await this.#holding(`interval:${key}`, scheduleTime, hold, callback);
        if (ran) this.logger.debug(`Schedule interval ${key} finished ${Date.now() - now}ms`);
      } catch (e) {
        this.logger.error(`Schedule interval ${key} error: ${Scheduler.#described(e)}`);
      } finally {
        this.lockMap.delete(key);
        this.#overdue.delete(key);
      }
    };
    const interval = outsideCallers(() => LongTimer.every(scheduleTime, onPeriod));
    this.intervalMap.set(key, interval);
    return interval;
  }
  unregisterInterval(key: string) {
    const interval = this.intervalMap.get(key);
    if (interval) clearInterval(interval);
    this.intervalMap.delete(key);
    this.lockMap.delete(key);
  }
  getTimeout(key: string) {
    return this.timeoutMap.get(key);
  }
  registerTimeout(key: string, scheduleTime: number, callback: () => Promise<void>) {
    const onTime = async () => {
      try {
        const now = Date.now();
        this.logger.debug(`Schedule timeout ${key} started`);
        await callback();
        this.logger.debug(`Schedule timeout ${key} finished ${Date.now() - now}ms`);
      } catch (e) {
        this.logger.error(`Schedule timeout ${key} error: ${Scheduler.#described(e)}`);
      }
    };
    const timeout = outsideCallers(() => LongTimer.after(scheduleTime, onTime));
    this.timeoutMap.set(key, timeout);
    return timeout;
  }
  unregisterTimeout(key: string) {
    const timeout = this.timeoutMap.get(key);
    if (timeout) clearTimeout(timeout);
    this.timeoutMap.delete(key);
    this.lockMap.delete(key);
  }
  getInit(key: string) {
    return this.initMap.get(key);
  }
  registerInit(key: string, callback: () => Promise<void>, { once = false }: { once?: boolean } = {}) {
    this.initMap.set(key, async () => {
      try {
        const now = Date.now();
        this.logger.debug(`Schedule init ${key} started`);
        if (once) await this.#once(key, callback);
        else await callback();
        this.logger.debug(`Schedule init ${key} finished ${Date.now() - now}ms`);
      } catch (e) {
        this.logger.error(`Schedule init ${key} error: ${Scheduler.#described(e)}`);
      }
    });
  }
  unregisterInit(key: string) {
    this.initMap.delete(key);
  }
  async _runInit() {
    await Promise.all([...this.initMap.values()].map((callback) => callback()));
  }
  halt() {
    this.#destroyed = true;
    for (const cron of this.cronMap.values()) cron.stop();
    for (const interval of this.intervalMap.values()) clearInterval(interval);
    for (const timeout of this.timeoutMap.values()) clearTimeout(timeout);
  }
  getDestroy(key: string) {
    return this.destroyMap.get(key);
  }
  registerDestroy(key: string, callback: () => Promise<void>) {
    this.destroyMap.set(key, async () => {
      try {
        const now = Date.now();
        this.logger.debug(`Schedule destroy ${key} started`);
        await callback();
        this.logger.debug(`Schedule destroy ${key} finished ${Date.now() - now}ms`);
      } catch (e) {
        this.logger.error(`Schedule destroy ${key} error: ${Scheduler.#described(e)}`);
      }
    });
  }
  unregisterDestroy(key: string) {
    this.destroyMap.delete(key);
  }
  async _runDestroy() {
    await Promise.all([...this.destroyMap.values()].map((callback) => callback()));
  }
  //? `Bun.cron` plans the next tick only once a run ends, so one that hangs would stop its job without a word.
  async #watched(key: string, nextTick: number | null, run: () => Promise<void>) {
    if (nextTick === null) return await run();
    const overdue = LongTimer.after(nextTick - Date.now(), () => this.#warnOverdue(key)).unref();
    try {
      await run();
    } finally {
      clearInterval(overdue);
    }
  }
  #warnOverdue(job: string) {
    this.logger.warn(
      `Schedule ${job} is still running past its next tick, and runs again only once it ends or its \`timeout\` is up`,
    );
  }
  async #holding(
    lease: string,
    periodMs: number,
    { release, renew = true, until }: { release: boolean; renew?: boolean; until: number },
    run: () => Promise<void>,
  ) {
    const ttlMs = renew ? Math.max(periodMs, Scheduler.#shortestLeaseMs) : periodMs;
    if (!(await this.#acquire(lease, () => ttlMs, { until, owner: this.#owner }))) return false;
    const heldAt = Date.now();
    const stopRenewing = renew ? this.#renewing(lease, ttlMs) : null;
    try {
      await ServerHold.during(`schedule:${lease}`, run);
      return true;
    } finally {
      stopRenewing?.();
      if (release) await this.#release(lease);
      else if (ttlMs > periodMs) await this.#keep(lease, periodMs - ((Date.now() - heldAt) % periodMs));
    }
  }
  #warnLost(lease: string) {
    this.logger.warn(
      `Schedule ${lease} runs on another instance too: this one renewed its lease too late, after it stood still or could not reach the cache`,
    );
  }
  //* A run that falls into an outage of the cache waits for its end, or a daily job would miss a day over a minute. The
  //* owner may ask again for what it already holds, as a lease granted by an answer that was lost.
  async #acquire(
    lease: string,
    ttlMs: () => number,
    { until, owner }: { until: number; owner: string },
  ): Promise<boolean> {
    for (let waited = false; ; waited = true) {
      try {
        return await this.cache.acquireLease(Scheduler.#topic, lease, owner, ttlMs());
      } catch (e) {
        if (!DatabaseUnavailableError.is(e) || this.#destroyed || Date.now() >= until) throw e;
        if (!waited) this.logger.warn(`Schedule ${lease} waits for the cache, which decides who runs it: ${e}`);
        await Bun.sleep(Scheduler.#retryMs);
      }
    }
  }
  //? The run itself is over, and a lease that could not be given back lapses by itself.
  async #release(lease: string) {
    await this.cache
      .releaseLease(Scheduler.#topic, lease, this.#owner)
      .catch((e: unknown) => this.logger.warn(`Schedule lease ${lease} was not released: ${String(e)}`));
  }
  //? A quick interval's lease outlasts its period while the job runs, and ends with the period once it is done.
  async #keep(lease: string, ttlMs: number) {
    await this.cache
      .acquireLease(Scheduler.#topic, lease, this.#owner, ttlMs)
      .catch((e: unknown) => this.logger.warn(`Schedule lease ${lease} was not shortened: ${String(e)}`));
  }
  #renewing(lease: string, ttlMs: number) {
    let isLost = false;
    const timer = LongTimer.every(ttlMs / 3, () => {
      //? Not `renewLease`: one that lapsed while the cache was away is free, and the run it stands for still goes on.
      void this.cache
        .acquireLease(Scheduler.#topic, lease, this.#owner, ttlMs)
        .then((isHeld) => {
          if (!isHeld && !isLost) this.#warnLost(lease);
          isLost = !isHeld;
        })
        .catch((e: unknown) => this.logger.warn(`Schedule lease ${lease} was not renewed: ${String(e)}`));
    });
    return () => clearInterval(timer);
  }
  // One instance at a time; a waiter lets the finished run stand for it, so concurrent boots create one root admin.
  async #once(key: string, run: () => Promise<void>) {
    const lease = `init:${key}`;
    let waited = false;
    while (!(await this.cache.acquireLease(Scheduler.#topic, lease, this.#owner, Scheduler.#runningLeaseMs))) {
      waited = true;
      await Bun.sleep(250);
    }
    const stopRenewing = this.#renewing(lease, Scheduler.#runningLeaseMs);
    try {
      if (waited && (await this.cache.get(Scheduler.#topic, `${lease}:done`))) return;
      await run();
      await this.cache.set(Scheduler.#topic, `${lease}:done`, this.#owner, { expireAt: dayjs().add(1, "minute") });
    } finally {
      stopRenewing();
      await this.#release(lease);
    }
  }
  static #described(error: unknown): string {
    if (DatabaseUnavailableError.is(error)) return String(error);
    return error instanceof Error ? (error.stack ?? String(error)) : String(error);
  }
  override async onDestroy() {
    this.halt();
    this.#unwatchWake?.();
    this.#unwatchWake = null;
    this.#wakes.clear();
    this.cronMap.clear();
    this.intervalMap.clear();
    this.timeoutMap.clear();
    this.initMap.clear();
    this.destroyMap.clear();
    this.lockMap.clear();
  }
}
