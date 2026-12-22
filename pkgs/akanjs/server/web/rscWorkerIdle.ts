import type { Logger } from "akanjs/common";
import { MemoryLimit } from "../memoryLimit";
import { isDevBuild } from "../routing/devBuild";
import type { RscHostRequests } from "./rscHostRequests";
import { type RscWorkerHostStatus, RscWorkerProcess, type RscWorkerStatus } from "./rscWorkerProcess";
import type { RscWorkerRecycler } from "./rscWorkerRecycler";

export class RscWorkerIdle {
  //? A longer timer overflows 32 bits and fires at once.
  static readonly #maxTimerMs = 2 ** 31 - 1;
  static readonly #wakeGraceMs = 10_000;
  readonly #idleMs: number | null;
  readonly #worker: RscWorkerProcess;
  readonly #requests: RscHostRequests;
  readonly #recycler: RscWorkerRecycler;
  readonly #logger: Logger;
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(worker: RscWorkerProcess, requests: RscHostRequests, recycler: RscWorkerRecycler, logger: Logger) {
    this.#worker = worker;
    this.#requests = requests;
    this.#recycler = recycler;
    this.#logger = logger;
    const seconds = isDevBuild() ? null : MemoryLimit.parsePositiveIntEnv("AKAN_RSC_WORKER_IDLE_SECONDS");
    this.#idleMs = seconds === null ? null : seconds * 1_000;
  }

  /** What readiness reads: a stopped worker, and one a request just woke, take renders, so the replica stays ready. */
  static readiness({
    status,
    wokeAtMono,
  }: {
    status: RscWorkerHostStatus;
    wokeAtMono: number | null;
  }): RscWorkerStatus {
    if (status === "idle") return "ready";
    const waking = wokeAtMono !== null && performance.now() - wokeAtMono < RscWorkerIdle.#wakeGraceMs;
    return status === "starting" && waking ? "ready" : status;
  }

  onReady(): void {
    this.#requests.touch();
    if (this.#idleMs !== null && !this.#timer) this.#arm(this.#idleMs);
  }

  stop(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }

  #arm(ms: number): void {
    this.#timer = setTimeout(() => this.#check(), Math.min(ms, RscWorkerIdle.#maxTimerMs));
    this.#timer.unref?.();
  }

  #check(): void {
    this.#timer = null;
    if (this.#worker.killed || this.#idleMs === null) return;
    const busy = this.#worker.status !== "ready" || this.#recycler.rollingRecycle !== null || this.#requests.busy;
    const quietMs = performance.now() - this.#requests.lastUsedAtMono;
    if (busy || quietMs < this.#idleMs) {
      this.#arm(busy ? this.#idleMs : this.#idleMs - quietMs);
      return;
    }
    const { proc } = this.#worker;
    this.#logger.info(`[rsc] worker idle for ${Math.round(quietMs / 1_000)}s, stopping pid=${proc.pid}`);
    this.#worker.sleep();
    RscWorkerProcess.terminate(proc);
  }
}
