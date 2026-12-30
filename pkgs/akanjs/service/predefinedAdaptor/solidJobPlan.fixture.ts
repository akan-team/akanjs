import type { AkanJobOptions } from "../ipcTypes";
import { Dice } from "./sql/drawn/Dice.fixture";

export interface PlannedRun {
  ms: number;
  fails?: true;
  /** Queues another job of the same name first thing. */
  adds?: PlannedJob;
  /** After so many microtasks, which decide what else the server is in the middle of. */
  ticks?: number;
}

export interface PlannedJob extends Pick<AkanJobOptions, "attempts" | "delay" | "priority"> {
  backoff?: number;
  /** What each of its runs does, the last one also every run after it. */
  runs: PlannedRun[];
}

type JobAct =
  | { does: "add"; server: number; queue: number; jobs: PlannedJob[] }
  | { does: "stop"; server: number; budgetMs: number }
  | { does: "kill" | "start"; server: number };

export type JobMove = JobAct & { after: number };

/** What happens to the servers that share one SQLite file, and to the jobs they queue there. */
export interface JobPlan {
  /** The `concurrency` of each queue. */
  queues: number[];
  servers: number;
  moves: JobMove[];
}

const lengths = [0, 0, 0, 1, 5, 50, 400, 1_000, 2_000, 5_000, 14_000, 25_000, 45_000, 95_000] as const;
const waits = [0, 0, 0, 1, 7, 50, 400, 1_000, 1_999, 2_000, 6_000, 10_000, 30_000, 31_000, 60_000] as const;
const acts = ["add", "add", "add", "add", "add", "kill", "stop", "start", "start"] as const;

const jobOf = (dice: Dice, isAdded = false): PlannedJob => {
  const attempts = dice.maybe(1, 2, () => 1 + dice.upTo(4));
  const runOf = (): PlannedRun => ({
    ms: dice.of(lengths),
    ...(dice.isIn(1, 3) ? { fails: true as const } : {}),
    ...(!isAdded && dice.isIn(1, 5) ? { adds: jobOf(dice, true), ticks: dice.upTo(4) } : {}),
  });
  return {
    ...(attempts ? { attempts } : {}),
    ...(attempts && dice.isIn(1, 2) ? { backoff: dice.of([1_000, 3_000, 10_000]) } : {}),
    ...(dice.isIn(1, 5) ? { delay: dice.of([1, 500, 2_000, 30_000, 120_000]) } : {}),
    ...(dice.isIn(1, 7) ? { priority: dice.of([1, 1, 2, 10]) } : {}),
    runs: Array.from({ length: 1 + dice.upTo(attempts ?? 1) }, runOf),
  };
};

const moveOf = (dice: Dice, { queues, servers }: Pick<JobPlan, "queues" | "servers">): JobMove => {
  const [after, does, server] = [dice.of(waits), dice.of(acts), dice.upTo(servers)];
  if (does === "stop") return { after, does, server, budgetMs: dice.of([0, 500, 3_000, 15_000, 15_000]) };
  if (does !== "add") return { after, does, server };
  const jobs = Array.from({ length: dice.of([1, 1, 1, 2, 3, 6]) }, () => jobOf(dice));
  return { after, does, server, queue: dice.upTo(queues.length), jobs };
};

export const jobPlanOf = (seed: number): JobPlan => {
  const dice = new Dice(seed);
  const world = { queues: dice.some([1, 1, 2, 3], 1, 2), servers: 1 + dice.upTo(3) };
  return { ...world, moves: Array.from({ length: 1 + dice.upTo(9) }, () => moveOf(dice, world)) };
};

const without = <Item extends object>(item: Item, keys: readonly (keyof Item)[]) =>
  keys
    .filter((key) => item[key] !== undefined)
    .map((key) => Object.fromEntries(Object.entries(item).filter(([each]) => each !== key)) as Item);

const simplerRuns = (run: PlannedRun): PlannedRun[] => [
  ...without(run, ["adds", "ticks", "fails"]),
  ...(run.adds ? simplerJobs(run.adds).map((adds) => ({ ...run, adds })) : []),
  ...[0, 1_000].filter((ms) => ms < run.ms).map((ms) => ({ ...run, ms })),
];

const simplerJobs = (job: PlannedJob): PlannedJob[] => [
  ...(job.runs.length > 1 ? job.runs.map((_, at) => ({ ...job, runs: job.runs.toSpliced(at, 1) })) : []),
  ...without(job, ["delay", "priority", "backoff", "attempts"]),
  ...job.runs.flatMap((run, at) => simplerRuns(run).map((simpler) => ({ ...job, runs: job.runs.with(at, simpler) }))),
];

const simplerMoves = (move: JobMove): JobMove[] => [
  ...(move.server ? [{ ...move, server: 0 }] : []),
  ...[0, 1_000, 10_000].filter((after) => after < move.after).map((after) => ({ ...move, after })),
  ...(move.does === "add"
    ? [
        ...(move.jobs.length > 1 ? move.jobs.map((_, at) => ({ ...move, jobs: move.jobs.toSpliced(at, 1) })) : []),
        ...move.jobs.flatMap((job, at) =>
          simplerJobs(job).map((simpler) => ({ ...move, jobs: move.jobs.with(at, simpler) })),
        ),
      ]
    : []),
];

const simplerOf = (plan: JobPlan): JobPlan[] => [
  ...plan.moves.map((_, at) => ({ ...plan, moves: plan.moves.toSpliced(at, 1) })),
  ...(plan.moves.every(({ server }) => server < plan.servers - 1) ? [{ ...plan, servers: plan.servers - 1 }] : []),
  ...plan.queues.flatMap((concurrency, at) => (concurrency > 1 ? [{ ...plan, queues: plan.queues.with(at, 1) }] : [])),
  ...plan.moves.flatMap((move, at) =>
    simplerMoves(move).map((simpler) => ({ ...plan, moves: plan.moves.with(at, simpler) })),
  ),
];

/** The smallest plan that still fails, one step simpler at a time. */
export const shrunkFrom = async (plan: JobPlan, fails: (plan: JobPlan) => Promise<boolean>): Promise<JobPlan> => {
  for (const simpler of simplerOf(plan))
    if (simpler.servers && (await fails(simpler))) return await shrunkFrom(simpler, fails);
  return plan;
};
