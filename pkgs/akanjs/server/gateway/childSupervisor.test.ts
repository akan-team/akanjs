import { afterEach, describe, expect, spyOn, test } from "bun:test";
import path from "node:path";
import { Logger } from "akanjs/common";
import { RestartSchedule } from "../../common/restartSchedule";
import { ChildSupervisor } from "./childSupervisor";
import type { DevHostChannel } from "./devHostChannel";
import { type ChildState, GatewayChildren } from "./gatewayChildren";
import { GatewayConfig } from "./gatewayConfig";
import type { GatewayLogging } from "./gatewayLogging";
import type { GatewayRooms } from "./gatewayRooms";

const { slowStartMs } = ChildSupervisor;
const cancels: (() => void)[] = [];
let clock: ReturnType<typeof spyOn> | null = null;
let now = 0;

afterEach(() => {
  ChildSupervisor.slowStartMs = slowStartMs;
  clock?.mockRestore();
  clock = null;
  for (const cancel of cancels.splice(0)) cancel();
});

/** One replica whose process answers nothing by itself, on a clock the test moves. */
const superviseOne = ({ isReady = true } = {}) => {
  now = 1_000;
  clock = spyOn(performance, "now").mockImplementation(() => now);
  const lines: string[] = [];
  const reports: object[] = [];
  const logger = {
    warn: (line: string) => lines.push(line),
    error: (line: string) => lines.push(line),
    verbose: () => undefined,
  } as unknown as Logger;
  const config = new GatewayConfig(path.join("/tmp", "server.ts"), { replica: 1, runtimeDir: "/tmp", port: 0 });
  const children = new GatewayChildren(logger);
  const exited = Promise.withResolvers<number>();
  const child: ChildState = {
    idx: 0,
    role: "all",
    proc: { killed: false, send: () => undefined, exited: exited.promise, kill: () => undefined } as never,
    ready: false,
    status: "starting",
    metrics: {},
    restart: new RestartSchedule(config.childRestartPolicy),
    restartCount: 0,
    restartPending: false,
    unansweredPings: 0,
    startedAtMono: now,
    slowStartWarnings: 0,
  };
  children.set(0, child);
  const supervisor = new ChildSupervisor({
    config,
    children,
    rooms: { removeChildRooms: () => undefined } as unknown as GatewayRooms,
    logging: { hub: null } as unknown as GatewayLogging,
    host: { reportBackendBuildStatus: (status: object) => reports.push(status) } as unknown as DevHostChannel,
    logger,
    onMessage: () => undefined,
  });
  cancels.push(() => {
    children.markStopping();
    child.restart.cancel();
    exited.resolve(0);
  });
  if (isReady)
    supervisor.markReady(0, {
      type: "ready",
      pid: 1000,
      replicaIdx: 0,
      role: "all",
      upstream: { type: "unix", socketPath: "/tmp/replica-0.sock" },
      rscWorker: null,
    });
  const pong = () => supervisor.markHealthy(0, { type: "health.pong", nonce: "n", sentAt: 0, rscWorker: null });
  const tick = (ms = GatewayConfig.healthPingMs) => {
    now += ms;
    supervisor.checkHealth();
  };
  const refuse = (ms: number, isGone = false) => {
    now += ms;
    supervisor.dialRefused(child, child.proc, { socketPath: "/tmp/replica-0.sock", isGone });
  };
  return { child, supervisor, lines, reports, pong, tick, refuse };
};

describe("ChildSupervisor health", () => {
  test("gives a replica up after the pings it did not answer, and never for the time between two checks", () => {
    const { child, pong, tick } = superviseOne();
    tick();
    pong();
    //? The gateway itself stood still: the pong of the ping before is still unread as the check runs.
    tick();
    tick(60_000);
    expect(child.restartCount).toBe(0);
    pong();
    tick();
    tick();
    expect(child.restartCount).toBe(0);
    tick();
    expect(child).toMatchObject({ restartCount: 1, status: "unhealthy", lastRestartReason: "health-timeout" });
  });

  test("tells the dev host which kind of replica it gave up on: a batch one is replaced with the gateway alone", () => {
    const { child, supervisor, reports } = superviseOne({ isReady: false });
    child.role = "batch";
    child.restart = new RestartSchedule({ min: 1, max: 1, maxAttempts: 0 });
    supervisor.scheduleRestart(child, child.proc, "exit:1");

    expect(reports).toEqual([
      { ok: false, scope: "batch", message: expect.stringContaining("Backend replica 0/batch failed") },
    ]);
  });

  test("keeps the reason of a restart when the exit it asked for arrives", () => {
    const { child, supervisor } = superviseOne();
    supervisor.scheduleRestart(child, child.proc, "health-timeout");
    supervisor.scheduleRestart(child, child.proc, "exit:137");
    expect(child).toMatchObject({ restartCount: 1, lastRestartReason: "health-timeout" });
  });

  test("calls a replica that answers pings starting until it is ready, and tells how long it has been, without ending it", () => {
    ChildSupervisor.slowStartMs = 10_000;
    const { child, supervisor, lines, pong, tick } = superviseOne({ isReady: false });
    for (let ticks = 0; ticks < 12; ticks++) {
      tick();
      pong();
    }
    expect(child).toMatchObject({ status: "starting", restartCount: 0 });
    expect(lines).toEqual([
      "Child 0/all has been starting for 10s and is not ready to serve",
      "Child 0/all has been starting for 20s and is not ready to serve",
    ]);
    supervisor.markReady(0, { type: "ready", pid: 1, replicaIdx: 0, role: "all" });
    pong();
    tick(60_000);
    expect(child.status).toBe("healthy");
    expect(lines).toHaveLength(2);
  });

  test("raises a health limit shorter than two pings, below which every replica would be restarted for good", () => {
    const warn = spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    const previous = process.env.AKAN_HEALTH_TIMEOUT_MS;
    try {
      process.env.AKAN_HEALTH_TIMEOUT_MS = "1500";
      const config = new GatewayConfig(path.join("/tmp", "server.ts"), { replica: 1, runtimeDir: "/tmp", port: 0 });
      expect(config.healthTimeoutMs).toBe(2 * GatewayConfig.healthPingMs);
      expect(String(warn.mock.calls[0]?.[0])).toContain("AKAN_HEALTH_TIMEOUT_MS=1500 is shorter than two health pings");
    } finally {
      warn.mockRestore();
      if (previous === undefined) delete process.env.AKAN_HEALTH_TIMEOUT_MS;
      else process.env.AKAN_HEALTH_TIMEOUT_MS = previous;
    }
  });
});

describe("ChildSupervisor refused dials", () => {
  test("replaces a replica at once when its socket is gone", () => {
    const { child, refuse } = superviseOne();
    refuse(0, true);
    expect(child).toMatchObject({ restartCount: 1, lastRestartReason: "upstream-open-failed" });
  });

  test("leaves a busy one alone: a run of refusals ends with the next answer, and a silent one is the health check's", () => {
    const { child, supervisor, refuse } = superviseOne();
    for (let ms = 0; ms < 4_000; ms += 300) refuse(300);
    expect(child.restartCount).toBe(0);
    supervisor.dialAnswered(child);
    refuse(300);
    expect(child.refused?.sinceMono).toBe(now);
    expect(child.restartCount).toBe(0);
  });

  test("replaces one that answers pings and yet takes no dial, but not for two busy moments far apart", () => {
    const { child, pong, refuse } = superviseOne();
    refuse(0);
    now += 60_000;
    pong();
    refuse(10);
    expect(child.restartCount).toBe(0);
    for (let ms = 0; ms < 3_000; ms += 300) {
      refuse(300);
      if (child.restartCount === 0) pong();
    }
    expect(child).toMatchObject({ restartCount: 1, lastRestartReason: "upstream-open-failed" });
  });
});
