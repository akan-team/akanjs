import type { AkanJob, AkanWorker } from "../ipcTypes";
import { outsideCallers } from "../outsideCallers";
import type { ProcessWorkerOptions } from "./queue.adaptor";
import type { SolidQueue } from "./solidQueue.adaptor";

/** Runs the jobs of one name, `concurrency` at once: on a poll, and at once when told that one came. */
export class SolidWorker implements AkanWorker {
  #timer: Timer | null = null;
  readonly #held = new Set<Promise<void>>();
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
    this.#timer = outsideCallers(() => setInterval(() => void this.#poll(), pollIntervalMs));
    this.wake();
  }

  //? A job runs in none of the request, or of the transaction, that queued it or another one of its name.
  wake() {
    outsideCallers(() => void this.pump());
  }

  async pump() {
    await this.#openLane(async () => await this.queue.failStalled(this.name, this.options));
  }

  //? Lanes that never run empty would leave a job whose process died unfailed for as long as there is work.
  async #poll() {
    if (this.#laneNum < this.#maxLanes) await this.pump();
    else await this.#hold(this.queue.failStalled(this.name, this.options).catch((error: unknown) => this.#warn(error)));
  }

  async #openLane(before?: () => Promise<void>) {
    if (this.#closed) return;
    if (this.#laneNum >= this.#maxLanes) {
      this.#isRefused = true;
      return;
    }
    this.#laneNum += 1;
    await this.#hold(this.#run(before));
  }

  async #hold(work: Promise<void>) {
    this.#held.add(work);
    await work;
    this.#held.delete(work);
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
      this.#warn(error);
    } finally {
      this.#laneNum -= 1;
    }
  }

  #warn(error: unknown) {
    this.queue.logger.warn(
      `Solid worker ${this.name} could not take jobs: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  async close() {
    this.#closed = true;
    if (this.#timer) clearInterval(this.#timer);
    await Promise.all(this.#held);
  }
}
