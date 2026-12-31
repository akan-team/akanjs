import { afterAll, beforeAll, beforeEach, describe, expect, jest, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { type BackendEnv, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { by, type DatabaseCls, DatabaseRegistry, type DocumentSchema, from, into } from "akanjs/document";
import { type DatabaseService, serve, ServiceModel } from "akanjs/service";
import { endpoint } from "../signal/endpoint";
import { Public } from "../signal/guards";
import { internal } from "../signal/internal";
import { Ws } from "../signal/internalArg";
import { serverSignal } from "../signal/serverSignal";
import { DatabaseSignal } from "../signal/signalRegistry";
import { slice } from "../signal/slice";
import { WsCleanups } from "../signal/wsCleanups";
import { setTestEnv } from "../store/store.fixture";
import { TestFolders } from "../test/testFolders";
import { TestPort } from "../test/testPort";
import { until } from "../test/until";
import { AkanLib } from "./akanLib";
import { AkanOption } from "./akanOption";

setTestEnv("liveOrderTest");
const { AkanServer } = await import("./akanServer");

const JobInput = via((f) => ({ title: f(String), progress: f(Int, { default: 0 }) }));
const JobObject = via(JobInput, (f) => ({ team: f.secret(String, { default: "ours" }) }));
const JobLight = via(JobObject, ["title", "progress"] as const, (resolve) => ({
  label: resolve(String).optional(),
}));
const JobFull = via(JobObject, JobLight, () => ({}));
const JobInsight = via(JobFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) }));
const jobConstant = ConstantRegistry.buildModel("job", JobInput, JobObject, JobFull, JobLight, JobInsight, {
  JobInput,
  JobObject,
  JobFull,
  JobLight,
  JobInsight,
});
class JobFilter extends from(JobFull, () => ({ query: {}, sort: {} })) {}
class JobDoc extends by(JobFull) {}
let hooking: (job: Job) => Promise<unknown> = async () => undefined;
class JobModel extends into(JobDoc, JobFilter, jobConstant, () => ({})) {
  static override _onSchema(schema: DocumentSchema) {
    schema.post<Job>("update", async function () {
      await hooking(this);
    });
  }
}
const jobDatabase = DatabaseRegistry.buildModel(
  "job",
  JobInput as unknown as DatabaseCls<InstanceType<typeof JobInput>>,
  JobDoc,
  JobModel,
  JobObject,
  JobInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  JobFilter,
);
class JobService extends serve(jobDatabase, () => ({})) {
  async moveJob(id: string, team: string) {
    const job = await (this as unknown as { getJob: (id: string) => Promise<MovableJob> }).getJob(id);
    return await job.set({ team }).save();
  }
}
interface MovableJob {
  set: (patch: { team: string }) => { save: () => Promise<Job> };
}
const jobServiceModel = ServiceModel.fromModel(JobService, jobConstant, jobDatabase);

interface Job {
  id: string;
  title: string;
  progress: number;
}

//? What a relation behind a busy pool does: how long it takes says nothing about how old the row is.
let resolving: (job: Job) => Promise<unknown> = async () => undefined;
class JobInternal extends internal(jobServiceModel, (builder) => ({
  label: builder.resolveField(String, { nullable: true }).exec(async (job) => {
    await resolving(job as unknown as Job);
    return "label";
  }),
})) {}

let ran: string[] = [];
const kept: WeakRef<object>[] = [];
class JobEndpoint extends endpoint(jobServiceModel, (builder) => ({
  jobSaid: builder.pubsub(JobLight, { guards: [Public] }).room("roomId", String),
  jobWatched: builder
    .pubsub(JobLight, { guards: [Public] })
    .room("roomId", String)
    .with(Ws)
    .exec((roomId, ws) => {
      for (const event of ["unsubscribe", "disconnect"] as const) ws.on(event, () => void ran.push(roomId), "watched");
    }),
  jobTyping: builder
    .message(Boolean, { guards: [Public] })
    .msg("name", String)
    .msg("key", String, { nullable: true })
    .with(Ws)
    .exec((name, key, ws) => {
      kept.push(new WeakRef(ws.on));
      ws.on("disconnect", () => void ran.push(name), key ?? undefined);
      return true;
    }),
  jobExporting: builder
    .message(Boolean, { guards: [Public] })
    .with(Ws)
    .exec((ws) => {
      const abort = () => void ran.push("aborted");
      ws.on("disconnect", abort);
      setTimeout(() => ws.off("disconnect", abort), 20);
      return true;
    }),
  jobHoarding: builder
    .message(Int, { guards: [Public] })
    .msg("count", Int)
    .with(Ws)
    .exec((count, ws) => {
      for (let at = 0; at < count; at += 1) ws.on("disconnect", () => void ran.push(`hoarded ${at}`));
      return count;
    }),
})) {}
class JobSlice extends slice(jobServiceModel, { guards: { root: Public, get: Public, cru: Public } }, (init) => ({
  inPublic: init({ guards: [Public] })
    .live()
    .exec(function () {
      return (this as unknown as { jobService: JobService }).jobService.queryAny();
    }),
  inTeam: init({ guards: [Public] })
    .live()
    .exec(() => ({ team: "ours" })),
})) {}
class JobServerSignal extends serverSignal(JobEndpoint, JobInternal) {}

type Written = DatabaseService & {
  createJob: (data: Omit<Job, "id">) => Promise<Job>;
  updateJob: (id: string, data: Omit<Job, "id">) => Promise<Job>;
  removeJob: (id: string) => Promise<Job>;
  moveJob: (id: string, team: string) => Promise<Job>;
};
type Frame = { type: string; key?: string; data?: Record<string, unknown> & { light?: Partial<Job> } };

//? Under the 10 s after which an event no longer waits for the one ahead of it.
const settled = async (done: () => boolean) => await until(done, 8_000, 10);

let dir: string;
let port = 0;
let server: InstanceType<typeof AkanServer>;
let service: Written;
let signal: { jobSaid: (roomId: string, job: unknown) => Promise<void> };

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "akan-live-order-"));
  port = TestPort.next();
  process.env.PORT = String(port);
  const env = {
    workspaceRoot: dir,
    solid: { filePath: path.join(dir, "solid.db") },
    database: { sqlite: { filePath: path.join(dir, "data.db"), journalMode: "WAL", busyTimeoutMs: 5000 } },
  } as unknown as BackendEnv;
  const lib = new AkanLib("liveOrderTest", {
    databases: [
      {
        constant: jobConstant,
        database: jobDatabase,
        service: jobServiceModel,
        signal: new DatabaseSignal(JobInternal, JobEndpoint, JobSlice, JobServerSignal),
      },
    ],
    services: [],
    scalars: [],
    option: new AkanOption(),
  });
  server = new AkanServer("liveOrderTest", env, "all", lib);
  await server.start({ listen: true, web: false });
  service = server.getService("job") as unknown as Written;
  signal = server.getSignal("job") as unknown as typeof signal;
});
afterAll(async () => {
  await server.stop();
  await TestFolders.remove(dir);
});
beforeEach(() => {
  resolving = async () => undefined;
  hooking = async () => undefined;
  ran = [];
});

const openSocket = async () => {
  const frames: Frame[] = [];
  const socket = new WebSocket(`ws://localhost:${port}/api/ws`);
  const closed = new Promise<number>((resolve) => {
    socket.addEventListener("close", (event) => resolve(event.code));
  });
  socket.addEventListener("message", (event) => frames.push(JSON.parse(String(event.data)) as Frame));
  await new Promise((resolve) => socket.addEventListener("open", resolve));
  const say = async (key: string, data: unknown[], subscribe?: boolean) => {
    const answers = frames.filter(({ type }) => type !== "pub").length;
    socket.send(JSON.stringify({ key, data, ...(subscribe === undefined ? {} : { subscribe }) }));
    await settled(() => frames.filter(({ type }) => type !== "pub").length > answers);
  };
  return { socket, closed, say, told: () => frames.filter(({ type }) => type === "pub").map(({ data }) => data ?? {}) };
};

describe("the events of a live list", () => {
  const eventsOf = (told: Frame["data"][], id: string) =>
    told.filter((data) => data?.id === id).map((data) => [data?.op, data?.light?.progress ?? null]);

  test("one row's reach the page in the order it was written, however long each took to resolve", async () => {
    const page = await openSocket();
    await page.say("jobLiveInPublic", [], true);
    const job = await service.createJob({ title: "report", progress: 0 });
    await settled(() => page.told().length === 1);
    resolving = ({ progress }) => Bun.sleep(progress === 1 ? 80 : 1);
    await service.updateJob(job.id, { title: "report", progress: 1 });
    await service.updateJob(job.id, { title: "report", progress: 2 });
    await settled(() => page.told().length === 3);
    expect(eventsOf(page.told(), job.id)).toEqual([
      ["enter", 0],
      ["update", 1],
      ["update", 2],
    ]);
    page.socket.close();
  });

  test("one row's end at what is stored, though a slow hook has an earlier write told last", async () => {
    const page = await openSocket();
    await page.say("jobLiveInPublic", [], true);
    const job = await service.createJob({ title: "hooked", progress: 0 });
    const held = Promise.withResolvers<void>();
    const reached = Promise.withResolvers<void>();
    hooking = async ({ progress }) => {
      if (progress !== 1) return;
      reached.resolve();
      await held.promise;
    };
    const slow = service.updateJob(job.id, { title: "hooked", progress: 1 });
    await reached.promise;
    await service.updateJob(job.id, { title: "hooked", progress: 2 });
    await settled(() => page.told().length === 2);
    held.resolve();
    await slow;
    await settled(() => page.told().length === 4);
    expect(eventsOf(page.told(), job.id)).toEqual([
      ["enter", 0],
      ["update", 2],
      ["update", 1],
      ["update", 2],
    ]);
    page.socket.close();
  });

  test("one row stays in a list by a secret field, whose writes were told in another order", async () => {
    const page = await openSocket();
    await page.say("jobLiveInTeam", [], true);
    const job = await service.createJob({ title: "secret", progress: 0 });
    const held = Promise.withResolvers<void>();
    const reached = Promise.withResolvers<void>();
    hooking = async ({ progress }) => {
      if (progress !== 1) return;
      reached.resolve();
      await held.promise;
    };
    const slow = service.updateJob(job.id, { title: "secret", progress: 1 });
    await reached.promise;
    await service.updateJob(job.id, { title: "secret", progress: 2 });
    held.resolve();
    await slow;
    await settled(() => page.told().length === 4);
    expect(eventsOf(page.told(), job.id)).toEqual([
      ["enter", 0],
      ["update", 2],
      ["update", 1],
      ["update", 2],
    ]);
    expect(JSON.stringify(page.told())).not.toContain("ours");
    page.socket.close();
  });

  test("a list opened again shows a row's later changes, though another list of the model stayed open", async () => {
    const [page, other] = [await openSocket(), await openSocket()];
    await other.say("jobLiveInPublic", [], true);
    await page.say("jobLiveInTeam", [], true);
    const job = await service.createJob({ title: "again", progress: 0 });
    await service.moveJob(job.id, "theirs");
    await settled(() => page.told().length === 2);
    await page.say("jobLiveInTeam", [], false);
    await service.moveJob(job.id, "ours");
    await settled(() => other.told().length === 3);
    await page.say("jobLiveInTeam", [], true);
    await service.updateJob(job.id, { title: "again", progress: 1 });
    await settled(() => page.told().length === 3);
    expect(eventsOf(page.told(), job.id).at(-1)).toEqual(["update", 1]);
    for (const { socket } of [page, other]) socket.close();
  });

  test("a row removed right after it was created leaves last", async () => {
    const page = await openSocket();
    await page.say("jobLiveInPublic", [], true);
    let resolves = 0;
    resolving = () => Bun.sleep(resolves++ ? 1 : 80);
    const job = await service.createJob({ title: "gone", progress: 9 });
    await service.removeJob(job.id);
    await settled(() => page.told().length === 2);
    expect(eventsOf(page.told(), job.id).map(([op]) => op)).toEqual(["enter", "leave"]);
    page.socket.close();
  });

  test("a row that resolves slowly holds up no other row", async () => {
    const page = await openSocket();
    await page.say("jobLiveInPublic", [], true);
    const held = Promise.withResolvers<void>();
    resolving = ({ title }) => (title === "slow" ? held.promise : Promise.resolve());
    const slow = await service.createJob({ title: "slow", progress: 0 });
    const quick = await service.createJob({ title: "quick", progress: 0 });
    await settled(() => page.told().length === 1);
    expect(page.told().map(({ id }) => id)).toEqual([quick.id]);
    held.resolve();
    await settled(() => page.told().length === 2);
    expect(page.told().map(({ id }) => id)).toEqual([quick.id, slow.id]);
    page.socket.close();
  });

  test("a resolve that never ends holds a row for ten seconds, then has the list read again in its place", async () => {
    const page = await openSocket();
    await page.say("jobLiveInPublic", [], true);
    const job = await service.createJob({ title: "stuck", progress: 0 });
    await settled(() => page.told().length === 1);
    const never = Promise.withResolvers<void>();
    resolving = ({ progress }) => (progress === 1 ? never.promise : Promise.resolve());
    jest.useFakeTimers();
    try {
      await service.updateJob(job.id, { title: "stuck", progress: 1 });
      await service.updateJob(job.id, { title: "stuck", progress: 2 });
      jest.advanceTimersByTime(9_000);
    } finally {
      expect(page.told()).toHaveLength(1);
      jest.advanceTimersByTime(1_000);
      jest.useRealTimers();
    }
    await settled(() => page.told().length === 3);
    never.resolve();
    await Bun.sleep(30);
    expect(eventsOf(page.told(), job.id)).toEqual([
      ["enter", 0],
      ["invalidate", null],
      ["update", 2],
    ]);
    page.socket.close();
  });

  test("a resolve that fails has the list read again, and lets the events behind it go", async () => {
    const page = await openSocket();
    await page.say("jobLiveInPublic", [], true);
    const job = await service.createJob({ title: "broken", progress: 0 });
    await settled(() => page.told().length === 1);
    resolving = async ({ progress }) => {
      await Bun.sleep(progress === 1 ? 40 : 1);
      if (progress === 1) throw new Error("the relation is gone");
    };
    await service.updateJob(job.id, { title: "broken", progress: 1 });
    await service.updateJob(job.id, { title: "broken", progress: 2 });
    await settled(() => page.told().length === 3);
    expect(eventsOf(page.told(), job.id)).toEqual([
      ["enter", 0],
      ["update", 2],
      ["invalidate", null],
    ]);
    page.socket.close();
  });
});

describe("what a pubsub publishes to one room", () => {
  const jobOf = (progress: number) => ({
    id: "0".repeat(24),
    title: "said",
    progress,
    createdAt: new Date(),
    updatedAt: new Date(),
    removedAt: null,
  });

  test("arrives in the order it was published, and one room waits for no other", async () => {
    const page = await openSocket();
    await page.say("jobSaid", ["one"], true);
    await page.say("jobSaid", ["two"], true);
    resolving = ({ progress }) => Bun.sleep(progress === 1 ? 80 : 1);
    const said = [signal.jobSaid("one", jobOf(1)), signal.jobSaid("one", jobOf(2)), signal.jobSaid("two", jobOf(3))];
    await Promise.all(said);
    await settled(() => page.told().length === 3);
    expect(page.told().map(({ progress }) => progress)).toEqual([3, 1, 2]);
    page.socket.close();
  });

  test("one that cannot be sent fails for its caller alone", async () => {
    const page = await openSocket();
    await page.say("jobSaid", ["one"], true);
    resolving = ({ progress }) => Bun.sleep(progress === 1 ? 40 : 1);
    const [first, refused, last] = await Promise.allSettled([
      signal.jobSaid("one", jobOf(1)),
      signal.jobSaid("one", null),
      signal.jobSaid("one", jobOf(2)),
    ]);
    expect([first.status, refused.status, last.status]).toEqual(["fulfilled", "rejected", "fulfilled"]);
    await settled(() => page.told().length === 2);
    expect(page.told().map(({ progress }) => progress)).toEqual([1, 2]);
    page.socket.close();
  });
});

describe("the cleanups a socket's messages register", () => {
  test("run once when it closes, the last one of each key and every one without", async () => {
    const page = await openSocket();
    for (const [name, key] of [
      ["one", null],
      ["two", "typing"],
      ["three", null],
      ["four", "typing"],
      ["five", "reading"],
    ])
      await page.say("jobTyping", [name, key]);
    expect(ran).toEqual([]);
    page.socket.close();
    await settled(() => ran.length >= 4);
    await Bun.sleep(20);
    expect(ran.toSorted()).toEqual(["five", "four", "one", "three"]);
  });

  test("hold nothing else of the message that registered them", async () => {
    const page = await openSocket();
    kept.length = 0;
    for (let at = 0; at < 100; at += 1) await page.say("jobTyping", [`${at}`]);
    await Bun.sleep(20);
    Bun.gc(true);
    await Bun.sleep(20);
    Bun.gc(true);
    expect(kept.filter((ref) => ref.deref()).length).toBeLessThan(30);
    page.socket.close();
    await settled(() => ran.length === 100);
    expect(ran).toHaveLength(100);
  });

  test("can still be taken back by the call that registered them, after it answered", async () => {
    const page = await openSocket();
    await page.say("jobTyping", ["one"]);
    await page.say("jobExporting", []);
    await Bun.sleep(40);
    page.socket.close();
    await settled(() => ran.length >= 1);
    await Bun.sleep(20);
    expect(ran).toEqual(["one"]);
  });

  test("a room taken again keeps one of each key", async () => {
    const page = await openSocket();
    for (let at = 0; at < 3; at += 1) await page.say("jobWatched", ["one"], true);
    await page.say("jobWatched", ["one"], false);
    expect(ran).toEqual(["one"]);
    page.socket.close();
  });

  test("a socket that holds too many is closed, and every one of them runs", async () => {
    const page = await openSocket();
    await page.say("jobHoarding", [WsCleanups.max]);
    await Bun.sleep(20);
    expect(ran).toEqual([]);
    page.socket.send(JSON.stringify({ key: "jobTyping", data: ["last straw"] }));
    expect(await page.closed).toBe(1013);
    await settled(() => ran.length > WsCleanups.max);
    expect(ran).toHaveLength(WsCleanups.max + 1);
    expect(new Set(ran).size).toBe(WsCleanups.max + 1);
  });
});
