import type { Logger } from "akanjs/common";
import type { QueueAdaptor } from "akanjs/service";
import { replicaIdxOf } from "../../common/replicaIdx";
import { reasonMessage } from "../di/utils";
import { metricRegistry } from "./metricRegistry";

const queueJobs = metricRegistry.gauge(
  "akan_queue_jobs",
  "Jobs of a queue by state: waiting, delayed, running or failed. The first replica of a gateway reads them for all, every 15 seconds; hosts that share the queue each report it, so take the max of them and not the sum.",
  ["queue", "state"],
);
const oldestWaiting = metricRegistry.gauge(
  "akan_queue_oldest_waiting_seconds",
  "How long the job that has waited longest has been due, 0 with none waiting. Take the max of hosts that share the queue.",
  ["queue"],
);

/** The queue an app's jobs go to, with the name of each. */
export interface JobQueue {
  queue: QueueAdaptor | undefined;
  names: string[];
}

export class QueueGauges {
  static readonly everyMs = 15_000;
  readonly #logger: Pick<Logger, "warn">;
  #timer: Timer | null = null;
  #isFailing = false;

  constructor(logger: Pick<Logger, "warn">) {
    this.#logger = logger;
  }

  //? Every replica sees the whole queue and a gateway adds up the gauges of its replicas, so one of them reads it.
  start({ queue, names }: JobQueue, replicaIdx = replicaIdxOf(process.env.AKAN_REPLICA_IDX) ?? 0) {
    if (this.#timer || replicaIdx !== 0 || !queue?.stats || !names.length) return;
    let reading: Promise<void> | null = null;
    const read = () => {
      reading ??= this.#read(queue, names).finally(() => {
        reading = null;
      });
    };
    this.#timer = setInterval(read, QueueGauges.everyMs);
    this.#timer.unref();
    read();
  }

  stop() {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  async #read(queue: QueueAdaptor, names: string[]) {
    try {
      for (const { name, oldestWaitingMs, ...states } of (await queue.stats?.(names)) ?? []) {
        for (const [state, count] of Object.entries(states)) queueJobs.set(count, { queue: name, state });
        oldestWaiting.set(oldestWaitingMs / 1000, { queue: name });
      }
      this.#isFailing = false;
    } catch (error) {
      if (this.#timer && !this.#isFailing)
        this.#logger.warn(`The queue's metrics stand still until it answers again: ${reasonMessage(error)}`);
      this.#isFailing = true;
    }
  }
}
