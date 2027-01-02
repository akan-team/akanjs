import { afterEach, describe, expect, test } from "bun:test";
import { AkanLib, AkanOption } from "akanjs/server";
import { type AkanJobOptions, serve, ServiceModel } from "akanjs/service";
import { endpoint, internal, serverSignal, SignalRegistry } from "akanjs/signal";
import { liveServiceOf, runInternalOf, scheduledJobsOf, TestServer, type TestServerOptions } from "./testServer";
import { until } from "./until";

let sweepOn = false;
interface LiveSignal {
  mail: (to: string, options?: AkanJobOptions) => Promise<unknown>;
}
class LiveService extends serve("live" as const, ({ signal }) => ({ liveSignal: signal<LiveSignal>() })) {
  sweeps = 0;
  ticks = 0;
  readonly mailed: string[] = [];
  #isDown = true;
  async mail(to: string) {
    if (to === "first" && this.#isDown) {
      this.#isDown = false;
      throw new Error("the mail server is away for a moment");
    }
    this.mailed.push(to);
    return await Promise.resolve(true);
  }
  async sweep() {
    this.sweeps += 1;
    return await Promise.resolve(this.sweeps);
  }
}
const liveSrv = ServiceModel.from(LiveService);
class LiveEndpoint extends endpoint(liveSrv, () => ({})) {}
class LiveInternal extends internal(liveSrv, ({ cron, interval, process }) => ({
  mail: process(Boolean)
    .msg("to", String)
    .exec(async function (to) {
      return await this.liveService.mail(to);
    }),
  sweepNightly: cron("0 3 * * *", { operationMode: ["cloud"] }).exec(async function () {
    await this.liveService.sweep();
  }),
  pollHourly: interval(60 * 60 * 1000).exec(async function () {
    await this.liveService.sweep();
  }),
  tickOften: interval(5).exec(async function () {
    this.liveService.ticks += 1;
    await Promise.resolve();
  }),
  sweepWhenOn: cron("0 4 * * *", { enabled: () => sweepOn }).exec(async function () {
    await this.liveService.sweep();
  }),
})) {}
const live = SignalRegistry.registerService(
  "live",
  LiveInternal,
  LiveEndpoint,
  serverSignal(LiveEndpoint, LiveInternal),
);
const lib = new AkanLib("liveLib", {
  databases: [],
  services: [{ service: liveSrv, signal: live }],
  scalars: [],
  option: new AkanOption(),
});
const env = {
  repoName: "akan",
  serveDomain: "example.com",
  appName: "testServerLive",
  environment: "testing",
  operationMode: "local",
} as const;

describe("TestServer live services and internal jobs", () => {
  let server: TestServer | undefined;
  const boot = async (options: TestServerOptions = {}) => {
    server = new TestServer(env, [lib], { listen: false, ...options });
    await server.init();
    return server;
  };

  afterEach(async () => {
    await server?.terminate();
    server = undefined;
  });

  test("runs a job its operationMode keeps off this server, on the live service a test reads", async () => {
    const booted = await boot();
    const service = liveServiceOf<LiveService>(booted, "live");

    await runInternalOf(booted, "live", "sweepNightly");
    expect(service.sweeps).toBe(1);
    await runInternalOf(booted, "liveInternal", "pollHourly");
    expect(service.sweeps).toBe(2);
    expect(liveServiceOf<LiveService>(booted, "liveService")).toBe(service);
  });

  test("names the jobs an internal has when a test asks for one it lacks", async () => {
    const booted = await boot();
    await expect(runInternalOf(booted, "live", "sweep")).rejects.toThrow(
      'Internal "live" has no job "sweep" to run; it has sweepNightly, pollHourly, tickOften, sweepWhenOn.',
    );
    await expect(runInternalOf(booted, "ghost", "sweepNightly")).rejects.toThrow(
      'Internal "ghostInternal" is not registered.',
    );
  });

  test("lists each job with whether this server schedules it, asking an enabled function at that moment", async () => {
    const booted = await boot();
    const offHere = 'operationMode "local" is not in [cloud]';
    const disabled = "the internal is disabled (`enabled` is false)";
    expect(scheduledJobsOf(booted).filter(({ refName }) => refName === "live")).toEqual([
      { refName: "live", key: "mail", type: "process", scheduled: true },
      { refName: "live", key: "sweepNightly", type: "cron", scheduled: false, skipReason: offHere },
      { refName: "live", key: "pollHourly", type: "interval", scheduled: true },
      { refName: "live", key: "tickOften", type: "interval", scheduled: true },
      { refName: "live", key: "sweepWhenOn", type: "cron", scheduled: false, skipReason: disabled },
    ]);
    sweepOn = true;
    try {
      expect(scheduledJobsOf(booted).find(({ key }) => key === "sweepWhenOn")?.scheduled).toBe(true);
    } finally {
      sweepOn = false;
    }
  });

  test("runs a job again after its `backoff`, and a delayed one after its `delay`", async () => {
    const { liveSignal, mailed } = liveServiceOf<LiveService>(await boot(), "live");
    await liveSignal.mail("first", { attempts: 2, backoff: 20 });
    await until(() => mailed.includes("first"), 3_000);
    await liveSignal.mail("later", { delay: 20 });
    await until(() => mailed.includes("later"), 3_000);
  });

  test("holds the jobs on a clock when asked, and runs one only when the test does", async () => {
    const running = liveServiceOf<LiveService>(await boot(), "live");
    await until(() => running.ticks > 1);
    await server?.terminate();

    const booted = await boot({ holdJobs: true });
    const held = liveServiceOf<LiveService>(booted, "live");
    await Bun.sleep(40);
    expect(held.ticks).toBe(0);
    expect(scheduledJobsOf(booted).find(({ key }) => key === "tickOften")).toMatchObject({
      scheduled: false,
      skipReason: "the test holds the jobs on a clock (`holdJobs`)",
    });
    await runInternalOf(booted, "live", "tickOften");
    expect(held.ticks).toBe(1);
  });

  test("refuses a service before the server is started", () => {
    expect(() => liveServiceOf(new TestServer(env, [lib]), "live")).toThrow(
      "The test server is not started: await init() first.",
    );
  });
});
