import { afterEach, describe, expect, test } from "bun:test";
import { AkanLib, AkanOption } from "akanjs/server";
import { serve, ServiceModel } from "akanjs/service";
import { endpoint, internal, serverSignal, SignalRegistry } from "akanjs/signal";
import { liveServiceOf, runInternalOf, scheduledJobsOf, TestServer } from "./testServer";

let sweepOn = false;
class LiveService extends serve("live" as const, () => ({})) {
  sweeps = 0;
  async sweep() {
    this.sweeps += 1;
    return await Promise.resolve(this.sweeps);
  }
}
const liveSrv = ServiceModel.from(LiveService);
class LiveEndpoint extends endpoint(liveSrv, () => ({})) {}
class LiveInternal extends internal(liveSrv, ({ cron, interval }) => ({
  sweepNightly: cron("0 3 * * *", { operationMode: ["cloud"] }).exec(async function () {
    await this.liveService.sweep();
  }),
  pollHourly: interval(60 * 60 * 1000).exec(async function () {
    await this.liveService.sweep();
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
  const boot = async () => {
    server = new TestServer(env, [lib], { listen: false });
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
      'Internal "live" has no job "sweep" to run; it has sweepNightly, pollHourly, sweepWhenOn.',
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
      { refName: "live", key: "sweepNightly", type: "cron", scheduled: false, skipReason: offHere },
      { refName: "live", key: "pollHourly", type: "interval", scheduled: true },
      { refName: "live", key: "sweepWhenOn", type: "cron", scheduled: false, skipReason: disabled },
    ]);
    sweepOn = true;
    try {
      expect(scheduledJobsOf(booted).find(({ key }) => key === "sweepWhenOn")?.scheduled).toBe(true);
    } finally {
      sweepOn = false;
    }
  });

  test("refuses a service before the server is started", () => {
    expect(() => liveServiceOf(new TestServer(env, [lib]), "live")).toThrow(
      "The test server is not started: await init() first.",
    );
  });
});
