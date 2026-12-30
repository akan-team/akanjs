import { type Mock, spyOn } from "bun:test";
import path from "node:path";
import { AkanError } from "akanjs/base";
import { pass } from "../../test/fakeClock.fixture";
import { TestFolders } from "../../test/testFolders";
import type { AkanJob } from "../ipcTypes";
import { SolidDatabase } from "./solidDatabase";
import { type PlayedJob, type PlayedServer, SolidJobModel } from "./solidJobModel.fixture";
import type { JobMove, JobPlan, PlannedJob } from "./solidJobPlan.fixture";
import { SolidQueue } from "./solidQueue.adaptor";
import { getSolidConfig } from "./solidSqlite";

interface LiveServer {
  played: PlayedServer;
  queue: SolidQueue;
  file: SolidDatabase | null;
}

const never = <Value>() => new Promise<Value>(() => undefined);

/** Plays plans on the fake clock, each on a file of its own that every server of it opens. */
export class SolidJobPlayer {
  static readonly #longestMs = 6 * 60 * 60 * 1000;
  readonly #dir = TestFolders.make("akan-job-plans").dir;
  readonly #dead = new WeakSet<SolidDatabase>();
  readonly #spies: Pick<Mock<() => void>, "mockRestore">[] = [];
  #opened: SolidDatabase | null = null;
  #playNum = 0;
  #plan: JobPlan = { queues: [], servers: 0, moves: [] };
  #live: (LiveServer | null)[] = [];
  #servers: PlayedServer[] = [];
  #jobs: PlayedJob[] = [];

  constructor() {
    const { open } = SolidDatabase;
    const { write, read } = SolidDatabase.prototype;
    const dead = this.#dead;
    const opening = async (...args: Parameters<typeof open>) => {
      this.#opened = await open.apply(SolidDatabase, args);
      return this.#opened;
    };
    //? What a killed process was about to write never reaches the file, and nothing it waits for comes back.
    this.#spies.push(
      spyOn(SolidDatabase, "open").mockImplementation(opening),
      spyOn(SolidDatabase.prototype, "write").mockImplementation(function (this: SolidDatabase, ...args) {
        return dead.has(this) ? never() : write.apply(this, args);
      } as typeof write),
      spyOn(SolidDatabase.prototype, "read").mockImplementation(function (this: SolidDatabase, ...args) {
        return dead.has(this) ? never() : read.apply(this, args);
      } as typeof read),
    );
  }

  close() {
    for (const spy of this.#spies) spy.mockRestore();
  }

  async faultsOf(plan: JobPlan): Promise<string[]> {
    this.#playNum += 1;
    [this.#plan, this.#live, this.#servers, this.#jobs] = [plan, [], [], []];
    for (let slot = 0; slot < plan.servers; slot++) await this.#start(slot);
    for (const move of plan.moves) {
      await pass(move.after);
      await this.#make(move);
      await pass(0);
    }
    if (!this.#live.some(Boolean)) await this.#start(0);
    const restless = await this.#rest();
    for (const slot of this.#live.keys()) this.#stop(slot, 15_000);
    await pass(20_000);
    return [...restless, ...new SolidJobModel(plan.queues, this.#servers, this.#jobs).faults()];
  }

  async #rest(): Promise<string[]> {
    const names = this.#plan.queues.map((_, queue) => `${queue}`);
    const queue = this.#live.find((server) => !!server)?.queue;
    for (let passed = 0; passed < SolidJobPlayer.#longestMs; passed += 10_000) {
      await pass(10_000);
      const stats = (await queue?.stats(names)) ?? [];
      if (stats.every(({ waiting, delayed, running }) => !waiting && !delayed && !running)) return [];
    }
    return ["a queue never comes to rest"];
  }

  async #make(move: JobMove) {
    if (move.does === "start") return await this.#start(move.server);
    if (move.does === "stop") return this.#stop(move.server, move.budgetMs);
    const live = this.#live[move.server];
    if (!live) return;
    if (move.does === "add") {
      for (const job of move.jobs) void this.#add(live, move.queue, job);
      return;
    }
    live.played.isKilled = true;
    if (live.file) this.#dead.add(live.file);
    this.#end(move.server, Date.now());
  }

  async #start(slot: number) {
    if (this.#live[slot]) return;
    const played = {
      name: `server ${this.#servers.length}`,
      upAt: Date.now(),
      servesTill: Number.POSITIVE_INFINITY,
      cutAt: Number.POSITIVE_INFINITY,
      isKilled: false,
    };
    const queue = new SolidQueue();
    Object.assign(queue, {
      config: getSolidConfig({
        solid: { filePath: path.join(this.#dir, `${this.#playNum}.db`), journalMode: "MEMORY", synchronous: "OFF" },
      }),
      queueName: "job-plans",
      workerId: played.name,
      logger: { error: () => undefined, warn: () => undefined, verbose: () => undefined },
    });
    await queue.onInit();
    const live = { played, queue, file: this.#opened };
    this.#servers.push(played);
    this.#live[slot] = live;
    for (const [name, concurrency] of this.#plan.queues.entries())
      queue.registerProcessWorker(`${name}`, async (job) => await this.#run(live, job), {
        concurrency,
        onFailed: (job, error) => {
          const isStalled = AkanError.is(error, "jobStalled");
          this.#playedOf(job)?.hooks.push({ at: Date.now(), attempt: job.attemptsMade, isStalled });
        },
      });
  }

  #stop(slot: number, budgetMs: number) {
    const live = this.#live[slot];
    if (!live) return;
    void live.queue.drain(budgetMs);
    this.#end(slot, Date.now() + budgetMs - Math.min(1_000, budgetMs / 4));
  }

  #end(slot: number, cutAt: number) {
    const live = this.#live[slot];
    if (!live) return;
    live.played.servesTill = Date.now();
    live.played.cutAt = cutAt;
    void live.queue.onDestroy();
    this.#live[slot] = null;
  }

  async #add(live: LiveServer, queue: number, plan: PlannedJob) {
    const job: PlayedJob = {
      no: this.#jobs.length,
      queue,
      plan,
      addedBy: live.played,
      addedAt: Date.now(),
      runs: [],
      hooks: [],
    };
    this.#jobs.push(job);
    const { runs: _, ...options } = plan;
    await live.queue.registerProcessQueue(`${queue}`, [job.no], options);
  }

  #playedOf({ data }: AkanJob) {
    return this.#jobs[(data as [number])[0]];
  }

  async #run(live: LiveServer, given: AkanJob) {
    const job = this.#playedOf(given);
    const run = job?.plan.runs[Math.min(job.runs.length, job.plan.runs.length - 1)];
    if (!job || !run) return;
    const [start, fails] = [Date.now(), !!run.fails];
    job.runs.push({ server: live.played, attempt: given.attemptsMade, start, end: start + run.ms, fails });
    for (let tick = 0; tick < (run.ticks ?? 0); tick++) await null;
    if (run.adds) await this.#add(live, job.queue, run.adds);
    if (run.ms) await Bun.sleep(run.ms);
    if (fails) throw new Error("refused");
  }
}
