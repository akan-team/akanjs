import { Logger } from "../../common/Logger";

export interface OpsJobState {
  id: string;
  status: string;
  startedAt: string;
  finishedAt?: string;
  error?: string;
}

export class OpsJobs<State extends OpsJobState> {
  static readonly maxRemembered = 20;
  static readonly idPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

  readonly #logger: Logger;
  readonly #label: string;
  readonly #jobs = new Map<string, State>();
  #running: Promise<void> | null = null;

  constructor(name: string, label: string) {
    this.#logger = new Logger(name);
    this.#label = label;
  }

  get(id: string) {
    return this.#jobs.get(id) ?? null;
  }

  start(job: State, work: (job: State) => Promise<void>): State | "busy" | "exists" {
    if (this.#jobs.has(job.id)) return "exists";
    if (this.#running) return "busy";
    this.#remember(job);
    this.#running = this.#execute(job, work).finally(() => {
      this.#running = null;
    });
    return { ...job };
  }

  async idle() {
    await this.#running;
  }

  async #execute(job: State, work: (job: State) => Promise<void>) {
    try {
      await work(job);
    } catch (error) {
      job.status = "failed";
      job.error = error instanceof Error ? error.message : String(error);
      this.#logger.error(`${this.#label} ${job.id} failed: ${job.error}`);
    } finally {
      job.finishedAt = new Date().toISOString();
    }
  }

  #remember(job: State) {
    this.#jobs.set(job.id, job);
    while (this.#jobs.size > OpsJobs.maxRemembered) {
      const oldest = this.#jobs.keys().next().value;
      if (oldest === undefined) break;
      this.#jobs.delete(oldest);
    }
  }
}
