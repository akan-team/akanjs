import { AkanError } from "akanjs/base";
import type { Logger } from "akanjs/common";
import type { AkanMetricsReport } from "akanjs/service";
import { MemoryLimit } from "../memoryLimit";
import { isDevBuild } from "../routing/devBuild";
import type { RscHostRequests } from "./rscHostRequests";
import { type RscProcess, RscWorkerProcess } from "./rscWorkerProcess";

interface RscRollingRecycle {
  oldProc: RscProcess;
  reason: string;
  reloadsSinceSpawn: number;
}

export class RscWorkerRecycler {
  static readonly #devMaxReloads = 10;
  static readonly #devMaxRssBytes = 768 * 1024 * 1024;
  static readonly #drainMs = 30_000;
  //? `LogForwarder` sends a line up to 20 ms after it was written, and the last render's error may be one.
  static readonly #lastLinesMs = 100;
  //? A new worker back at its share this soon needs that memory, and so would each one after it.
  static readonly #outgrownWithinMs = 60 * 60 * 1_000;
  rollingRecycle: RscRollingRecycle | null = null;
  #recycleCount = 0;
  #lastRecycleAtMono: number | null = null;
  #lastRecycleReason: string | undefined;
  #grantedRssBytes = 0;
  #recycleTimer: ReturnType<typeof setTimeout> | null = null;
  //? Workers already replaced that still render what they were sent.
  readonly #draining = new Map<RscProcess, ReturnType<typeof setTimeout>>();
  readonly #worker: RscWorkerProcess;
  readonly #requests: RscHostRequests;
  readonly #logger: Logger;

  constructor(worker: RscWorkerProcess, requests: RscHostRequests, logger: Logger) {
    this.#worker = worker;
    this.#requests = requests;
    this.#logger = logger;
    requests.onReleased = (proc) => {
      if (this.#draining.has(proc) && !requests.holds(proc)) this.#drain(proc, RscWorkerRecycler.#lastLinesMs);
    };
  }

  get recycleCount() {
    return this.#recycleCount;
  }

  get lastRecycleReason() {
    return this.#lastRecycleReason;
  }

  /** Replaces the worker now, or after a grace when it has requests: under steady traffic it never has none. */
  restartWhenIdle(reason: string): boolean {
    if (!this.#replaceable) return false;
    if (!this.#requests.busy) {
      this.#replace(reason);
      return true;
    }
    const graceMs = MemoryLimit.parsePositiveIntEnv("AKAN_RSC_WORKER_RECYCLE_GRACE_MS") ?? 5_000;
    this.#recycleTimer ??= setTimeout(() => {
      this.#recycleTimer = null;
      if (this.#replaceable) this.#replace(reason);
    }, graceMs);
    return false;
  }

  get #replaceable(): boolean {
    return !this.#worker.killed && this.#worker.status === "ready";
  }

  #replace(reason: string): void {
    if (this.#recycleTimer) clearTimeout(this.#recycleTimer);
    this.#recycleTimer = null;
    this.#lastRecycleReason = reason;
    this.#recycleCount += 1;
    this.#lastRecycleAtMono = performance.now();
    this.#logger.info(`[rsc] rolling recycle worker reason=${reason} oldPid=${this.#worker.proc.pid}`);
    this.#worker.status = "restarting";
    this.rollingRecycle = { oldProc: this.#worker.proc, reason, reloadsSinceSpawn: this.#worker.reloadsSinceSpawn };
    this.#worker.proc = this.#worker.spawn();
    this.#worker.wokeAtMono = performance.now();
  }

  /** Whether this worker was replaced, or is being replaced, and still answers what it was sent. */
  isRetiring(proc: RscProcess): boolean {
    return proc === this.rollingRecycle?.oldProc || this.#draining.has(proc);
  }

  forget(proc: RscProcess): void {
    if (proc === this.rollingRecycle?.oldProc) this.rollingRecycle = null;
    clearTimeout(this.#draining.get(proc));
    this.#draining.delete(proc);
  }

  stop(): void {
    if (this.#recycleTimer) clearTimeout(this.#recycleTimer);
    this.#recycleTimer = null;
    if (this.rollingRecycle) RscWorkerProcess.terminate(this.rollingRecycle.oldProc);
    this.rollingRecycle = null;
    for (const proc of [...this.#draining.keys()]) this.#endDrain(proc);
  }

  finishRollingRecycle(): void {
    const recycle = this.rollingRecycle;
    if (!recycle) return;
    this.rollingRecycle = null;
    this.#logger.info(
      `[rsc] rolling recycle ready reason=${recycle.reason} oldPid=${recycle.oldProc.pid} newPid=${this.#worker.proc.pid}`,
    );
    this.#worker.lastWorkerMetrics = {};
    const busy = this.#requests.holds(recycle.oldProc);
    this.#drain(recycle.oldProc, busy ? RscWorkerRecycler.#drainMs : RscWorkerRecycler.#lastLinesMs);
  }

  #drain(proc: RscProcess, ms: number): void {
    clearTimeout(this.#draining.get(proc));
    this.#draining.set(
      proc,
      setTimeout(() => this.#endDrain(proc), ms),
    );
  }

  #endDrain(proc: RscProcess): void {
    this.forget(proc);
    RscWorkerProcess.terminate(proc);
    this.#requests.failRequests(
      new AkanError("rscWorkerStopped", "rsc worker was replaced before it finished the render"),
      (requestId) => this.#requests.holderOf(requestId) === proc,
    );
  }

  shouldRecycleForReloadAccumulation(): boolean {
    const maxReloads = RscWorkerRecycler.#getRscMaxReloads();
    if (!maxReloads || this.#worker.reloadsSinceSpawn < maxReloads) return false;
    // A save-on-keystroke burst reloads in place; the counter stays over the threshold, so the next reload recycles.
    if (this.#lastRecycleAtMono === null) return true;
    const minIntervalMs = MemoryLimit.parsePositiveIntEnv("AKAN_RSC_WORKER_MIN_RECYCLE_INTERVAL_MS") ?? 1_000;
    return performance.now() - this.#lastRecycleAtMono >= minIntervalMs;
  }

  maybeRecycleFromMetrics(metrics: AkanMetricsReport): void {
    const { rssBytes = 0 } = metrics;
    const shareBytes = RscWorkerRecycler.#getRscMaxRssBytes(RscWorkerRecycler.#workersInContainer());
    const maxRssBytes = shareBytes && Math.max(shareBytes, this.#grantedRssBytes);
    if (maxRssBytes && rssBytes >= maxRssBytes && !this.#outgrows(maxRssBytes, rssBytes)) {
      this.restartWhenIdle(`rss>${Math.round(maxRssBytes / 1024 / 1024)}MiB`);
      return;
    }
    const maxRenderCount = MemoryLimit.parsePositiveIntEnv("AKAN_RSC_WORKER_MAX_RENDER_COUNT");
    if (maxRenderCount && (metrics.rscRenderCount ?? 0) >= maxRenderCount) {
      this.restartWhenIdle(`renderCount>${maxRenderCount}`);
      return;
    }
    const maxRouteModules = MemoryLimit.parsePositiveIntEnv("AKAN_RSC_WORKER_MAX_ROUTE_MODULES");
    if (maxRouteModules && (metrics.rscLoadedRouteModuleCount ?? 0) >= maxRouteModules) {
      this.restartWhenIdle(`routeModules>${maxRouteModules}`);
    }
  }

  //? Half as much again as it uses, not all the workers may take together: the others need their part of the container.
  #outgrows(maxRssBytes: number, rssBytes: number): boolean {
    const togetherBytes = RscWorkerRecycler.#getRscMaxRssBytes(1) ?? 0;
    const isNew =
      this.#lastRecycleAtMono !== null &&
      performance.now() - this.#lastRecycleAtMono < RscWorkerRecycler.#outgrownWithinMs;
    if (!isNew || rssBytes >= togetherBytes) return false;
    const isFirst = this.#grantedRssBytes === 0;
    this.#grantedRssBytes = Math.min(togetherBytes, Math.ceil(rssBytes * 1.5));
    const [reached, share, granted] = [rssBytes, maxRssBytes, this.#grantedRssBytes].map((bytes) =>
      Math.round(bytes / 1024 / 1024),
    );
    if (isFirst)
      this.#logger.warn(
        `[rsc] a new page worker is back at ${reached} MiB, above its share of ${share} MiB, so it may take up to ${granted} MiB from now on. Set AKAN_RSC_WORKER_MAX_RSS_MB to what one worker may take, or run fewer replicas in this container`,
      );
    return true;
  }

  // Production imports the pages bundle once at boot and never reloads, so only dev gets a threshold.
  static #getRscMaxReloads(): number | null {
    if (process.env.AKAN_RSC_WORKER_MAX_RELOADS !== undefined)
      return MemoryLimit.parsePositiveIntEnv("AKAN_RSC_WORKER_MAX_RELOADS");
    return isDevBuild() ? RscWorkerRecycler.#devMaxReloads : null;
  }

  static #getRscMaxRssBytes(sharers: number): number | null {
    return MemoryLimit.resolveMaxRssBytes({
      megabytesEnv: "AKAN_RSC_WORKER_MAX_RSS_MB",
      bytesEnv: "AKAN_RSC_WORKER_MAX_RSS",
      limitFraction: 0.55,
      // Dev has no limit to derive from, yet should recycle before swapping; well above the ~142MB post-boot baseline.
      fallbackBytes: isDevBuild() ? RscWorkerRecycler.#devMaxRssBytes : null,
      sharers,
    });
  }

  //? Each replica of one container has a page worker of its own, but a batch replica, which serves no pages.
  static #workersInContainer(): number {
    const [federation, , all] = (process.env.AKAN_REPLICA ?? "").split(",").map((count) => Number.parseInt(count, 10));
    return Math.max(1, (federation || 0) + (all || 0));
  }
}
