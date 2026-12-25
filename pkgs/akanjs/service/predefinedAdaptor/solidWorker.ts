import type { AkanJob, AkanWorker } from "../ipcTypes";
import type { ProcessWorkerOptions } from "./queue.adaptor";
import type { SolidQueue } from "./solidQueue.adaptor";

/** Runs the jobs of one name, one after another: on a poll, and at once when told that one came. */
export class SolidWorker implements AkanWorker {
  #timer: Timer | null = null;
  #pumping: Promise<void> | null = null;
  #closed = false;

  constructor(
    private readonly queue: SolidQueue,
    private readonly name: string,
    private readonly handler: (job: AkanJob) => Promise<unknown>,
    pollIntervalMs: number,
    private readonly options: ProcessWorkerOptions = {},
  ) {
    this.#timer = setInterval(() => void this.pump(), pollIntervalMs);
    void this.pump();
  }

  wake() {
    void this.pump();
  }

  async pump() {
    if (this.#closed || this.#pumping) return;
    this.#pumping = this.#run();
    await this.#pumping;
  }

  async #run() {
    try {
      await this.queue.failStalled(this.name, this.options);
      while (!this.#closed) {
        const job = await this.queue.claimJob(this.name);
        if (!job) return;
        await this.queue.runJob(job, this.handler, this.options);
      }
    } catch (error) {
      this.queue.logger.warn(
        `Solid worker ${this.name} could not take jobs: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.#pumping = null;
    }
  }

  async close() {
    this.#closed = true;
    if (this.#timer) clearInterval(this.#timer);
    await this.#pumping;
  }
}
