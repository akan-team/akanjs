import type { PlannedJob } from "./solidJobPlan.fixture";

export interface PlayedServer {
  name: string;
  upAt: number;
  /** When it took its last job. */
  servesTill: number;
  /** When it died, or took back the jobs that still ran as it stopped. */
  cutAt: number;
  isKilled: boolean;
}

export interface PlayedRun {
  server: PlayedServer;
  attempt: number;
  start: number;
  end: number;
  fails: boolean;
}

export interface PlayedJob {
  no: number;
  queue: number;
  plan: PlannedJob;
  addedBy: PlayedServer;
  addedAt: number;
  runs: PlayedRun[];
  /** Each call of `onFailed`. */
  hooks: { at: number; attempt: number; isStalled: boolean }[];
}

type RunEnd = "done" | "spent" | "back";

const pollMs = 2_000;
const leaseMs = 30_000;

/** Says what the docs' promises do not explain of what became of the jobs. */
export class SolidJobModel {
  constructor(
    private readonly queues: readonly number[],
    private readonly servers: readonly PlayedServer[],
    private readonly jobs: readonly PlayedJob[],
  ) {}

  faults(): string[] {
    return this.jobs.flatMap((job) =>
      [...this.#faultsInRuns(job), ...this.#faultsInStart(job), ...this.#faultsInOrder(job)].map(
        (fault) => `job ${job.no} ${fault}`,
      ),
    );
  }

  #faultsInRuns(job: PlayedJob): string[] {
    const attempts = job.plan.attempts ?? 1;
    let spents = new Set([0]);
    let mayBeDone = false;
    for (const [idx, run] of job.runs.entries()) {
      const before = job.runs[idx - 1];
      const spent = run.attempt - 1;
      if (!spents.has(spent) || spent >= attempts)
        return [
          `runs as attempt ${run.attempt} of ${attempts}, with ${[...spents].join(" or ") || "none left and all"} spent`,
        ];
      if (before && run.start < SolidJobModel.#freeAt(before)) return [`runs twice at once, at ${run.start}`];
      const ends = SolidJobModel.#endsOf(run);
      mayBeDone = ends.includes("done");
      spents = new Set([...(ends.includes("spent") ? [spent + 1] : []), ...(ends.includes("back") ? [spent] : [])]);
    }
    const [hook, ...more] = job.hooks;
    if (more.length) return [`reaches onFailed ${job.hooks.length} times`];
    if (!hook) return mayBeDone ? [] : ["is lost: it neither completed nor reached onFailed"];
    if (!spents.has(attempts) || hook.attempt !== attempts) return [`reaches onFailed with attempts left`];
    return this.#faultsInStalled(job, hook);
  }

  #faultsInStalled(job: PlayedJob, { at, isStalled }: PlayedJob["hooks"][number]): string[] {
    const diedAt = job.runs.at(-1)?.server.cutAt ?? at;
    if (!isStalled) return [];
    const watchedMs = Math.max(
      ...this.servers.map(({ upAt, servesTill }) => Math.min(servesTill, at) - Math.max(upAt, diedAt)),
    );
    return watchedMs > leaseMs + pollMs * 2
      ? [`reaches onFailed ${watchedMs} ms after its server was killed, beside one that lives`]
      : [];
  }

  /** A server starts what it queues itself at once, and what another queued with its next poll. */
  #faultsInStart(job: PlayedJob): string[] {
    const dueAt = job.addedAt + (job.plan.delay ?? 0);
    const start = job.runs[0]?.start ?? Number.POSITIVE_INFINITY;
    return this.servers.flatMap((server) => {
      const withinMs = server === job.addedBy && !job.plan.delay ? 0 : pollMs;
      if (server.upAt > dueAt || server.servesTill <= dueAt + withinMs || start <= dueAt + withinMs) return [];
      const busy = this.#runsOf(job.queue).filter(
        (run) => run.server === server && run.start <= dueAt + withinMs && SolidJobModel.#freeAt(run) >= dueAt,
      );
      return busy.length < (this.queues[job.queue] ?? 1)
        ? [`starts ${start - dueAt} ms after it was due, with a lane free on ${server.name}`]
        : [];
    });
  }

  #faultsInOrder(job: PlayedJob): string[] {
    const start = job.runs[0]?.start;
    if (start === undefined || job.plan.delay) return [];
    const passed = this.jobs.find(
      (other) =>
        other.queue === job.queue &&
        other.no < job.no &&
        !other.plan.delay &&
        (other.plan.priority ?? 0) <= (job.plan.priority ?? 0) &&
        (other.runs[0]?.start ?? Number.POSITIVE_INFINITY) > start,
    );
    return passed ? [`starts before job ${passed.no}, which was there first`] : [];
  }

  #runsOf(queue: number) {
    return this.jobs.filter((job) => job.queue === queue).flatMap(({ runs }) => runs);
  }

  static #freeAt({ end, server }: PlayedRun) {
    return Math.min(end, server.cutAt);
  }

  static #endsOf({ end, fails, server }: PlayedRun): RunEnd[] {
    const own = fails ? "spent" : "done";
    if (end < server.cutAt || (server.isKilled && end === server.cutAt)) return [own];
    const cut = server.isKilled ? "spent" : "back";
    return end === server.cutAt ? [own, cut] : [cut];
  }
}
