import type { AkanJob, AkanWorker } from "../ipcTypes";
import type { ProcessWorkerOptions } from "./queue.adaptor";
import type { SolidQueue } from "./solidQueue.adaptor";

/** Runs the jobs of one name, `concurrency` at once: on a poll, and at once when told that one came. */
export class SolidWorker implements AkanWorker {
  #timer: Timer | null = null;
  readonly #lanes = new Set<Promise<void>>();
  readonly #maxLanes: number;
  #laneNum = 0;
  #isRefused = false;
  #closed = false;

  constructor(
    private readonly queue: SolidQueue,
    private readonly name: string,
    private readonly handler: (job: AkanJob) => Promise<unknown>,
    pollIntervalMs: number,
    private readonly options: ProcessWorkerOptions = {},
  ) {
    this.#maxLanes = options.concurrency ?? 1;
    this.#timer = setInterval(() => void this.pump(), pollIntervalMs);
    void this.pump();
  }

  wake() {
    void this.pump();
  }

  async pump() {
    await this.#openLane(async () => await this.queue.failStalled(this.name, this.options));
  }

  async #openLane(before?: () => Promise<void>) {
    if (this.#closed) return;
    if (this.#laneNum >= this.#maxLanes) {
      this.#isRefused = true;
      return;
    }
    this.#laneNum += 1;
    const lane = this.#run(before);
    this.#lanes.add(lane);
    await lane;
    this.#lanes.delete(lane);
  }

  async #run(before?: () => Promise<void>) {
    try {
      await before?.();
      while (!this.#closed) {
        this.#isRefused = false;
        const job = await this.queue.claimJob(this.name);
        //? A job queued after this claim looked and before it answered found the lane still taken.
        if (!job && this.#isRefused) continue;
        if (!job) return;
        void this.#openLane();
        await this.queue.runJob(job, this.handler, this.options);
      }
    } catch (error) {
      this.queue.logger.warn(
        `Solid worker ${this.name} could not take jobs: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.#laneNum -= 1;
    }
  }

  async close() {
    this.#closed = true;
    if (this.#timer) clearInterval(this.#timer);
    await Promise.all(this.#lanes);
  }
}
