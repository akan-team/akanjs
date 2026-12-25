import { parseArgs } from "node:util";
import { Logger } from "akanjs/common";
import type { FailedJob, QueueAdaptor, QueueStats } from "akanjs/service";
import { errorMessageOf } from "../../common/errorMessageOf";
import type { JobQueue } from "../metrics/queueGauges";
import { jobUsage } from "./jobUsage";
import { OpsCommandError } from "./opsCommandError";

const jobActions = ["list", "rerun", "drop"] as const;
type JobAction = (typeof jobActions)[number];

interface JobArgs {
  action: JobAction;
  name: string | null;
  ids: string[];
  limit: number;
  showsArgs: boolean;
  json: boolean;
}

interface FailedId {
  id: string;
  error: string;
}

type JobResult =
  | { action: "list"; queues: QueueStats[] }
  | { action: "list"; name: string; jobs: (Omit<FailedJob, "args"> & { args?: unknown[] })[] }
  | {
      action: "rerun" | "drop";
      name: string;
      done: string[];
      notFound: string[];
      failed: FailedId[];
    };

/** The server that answers, beside the one that serves the app. */
export interface JobCommandHost {
  open: () => Promise<JobQueue>;
  stop: () => Promise<void>;
}

/** `ops jobs`: the jobs that failed for good, and what becomes of them. */
export class JobCommand {
  /** Prints the answer last, and returns the exit code. */
  static async run({ open, stop }: JobCommandHost, argv: string[]): Promise<number> {
    const args = JobCommand.parse(argv);
    const jobQueue = await open();
    let result: JobResult;
    try {
      result = await JobCommand.#answer(jobQueue, args);
    } finally {
      //? Logged, never thrown: it would replace the answer, and a job put back is in the queue by then.
      await stop().catch((error: unknown) => {
        new Logger("Jobs").error(`The server did not stop cleanly: ${errorMessageOf(error)}`);
      });
    }
    await JobCommand.#print(args.json ? JSON.stringify(result) : JobCommand.render(result));
    return "done" in result && result.notFound.length + result.failed.length ? 1 : 0;
  }

  static parse(argv: string[]): JobArgs {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        args: { type: "boolean", default: false },
        limit: { type: "string", default: "50" },
        json: { type: "boolean", default: false },
      },
    });
    const [action = "list", name = null, ...ids] = positionals;
    const limit = Number(values.limit);
    const isAction = jobActions.includes(action as JobAction);
    const isWhole = action === "list" ? !ids.length : !!name && ids.length > 0;
    if (!isAction || !isWhole || !Number.isInteger(limit) || limit < 1)
      throw new OpsCommandError("usage", `Usage:\n${jobUsage}`);
    return { action: action as JobAction, name, ids, limit, showsArgs: values.args, json: values.json };
  }

  static async #answer(
    { queue, names }: JobQueue,
    { action, name, ids, limit, showsArgs }: JobArgs,
  ): Promise<JobResult> {
    if (!JobCommand.#answers(queue))
      throw new OpsCommandError(
        "jobsUnsupported",
        "The queue adaptor of this app cannot list its jobs or run them again",
      );
    if (!name) return { action: "list", queues: await queue.stats(names) };
    //? A process that was renamed or removed leaves its failed jobs behind, which nothing would run again.
    if (!names.includes(name) && (action === "rerun" || !(await queue.failedJobs(name, 1)).length))
      throw new OpsCommandError(
        "unknownJob",
        `No process is named "${name}"; this app has ${names.join(", ") || "none"}`,
      );
    if (action === "list") {
      const jobs = await queue.failedJobs(name, limit);
      return { action, name, jobs: showsArgs ? jobs : jobs.map(({ args, ...job }) => job) };
    }
    const answer = { action, name, done: [] as string[], notFound: [] as string[], failed: [] as FailedId[] };
    for (const id of ids) {
      try {
        const isDone = await (action === "rerun" ? queue.rerunFailed(name, id) : queue.dropFailed(name, id));
        (isDone ? answer.done : answer.notFound).push(id);
      } catch (error) {
        answer.failed.push({ id, error: errorMessageOf(error) });
      }
    }
    return answer;
  }

  static #answers(queue?: QueueAdaptor): queue is Required<QueueAdaptor> {
    return !!(queue?.stats && queue.failedJobs && queue.rerunFailed && queue.dropFailed);
  }

  static render(result: JobResult): string {
    if ("queues" in result) {
      const rows = result.queues.map(({ name, waiting, delayed, running, failed }) => [
        name,
        `${waiting} waiting`,
        `${delayed} delayed`,
        `${running} running`,
        `${failed} failed`,
      ]);
      return JobCommand.#table(rows) || "This app declares no process";
    }
    if ("jobs" in result) {
      const rows = result.jobs.map(({ id, failedAt, attempts, error, args }) => [
        id,
        failedAt.toISOString(),
        `${attempts} ${attempts === 1 ? "run" : "runs"}`,
        error.split("\n", 1)[0] ?? "",
        ...(args ? [JSON.stringify(args)] : []),
      ]);
      return JobCommand.#table(rows) || `No job of ${result.name} has failed`;
    }
    const said = result.action === "rerun" ? "queued again with all its attempts" : "dropped";
    return [
      ...result.done.map((id) => `${id}  ${said}`),
      ...result.notFound.map((id) => `${id}  no failed job of ${result.name}`),
      ...result.failed.map(({ id, error }) => `${id}  ${error}`),
    ].join("\n");
  }

  static #table(rows: string[][]) {
    const widths = rows.reduce<number[]>(
      (all, row) => row.map((cell, idx) => Math.max(all[idx] ?? 0, cell.length)),
      [],
    );
    return rows
      .map((row) =>
        row
          .map((cell, idx) => cell.padEnd(widths[idx] ?? 0))
          .join("  ")
          .trimEnd(),
      )
      .join("\n");
  }

  //? Waits for stdout to take it: the process exits right after, which drops what a pipe still buffers.
  static async #print(text: string) {
    await new Promise<void>((resolve) => process.stdout.write(`${text}\n`, () => resolve()));
  }
}
