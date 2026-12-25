import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BackendEnv } from "akanjs/base";
import { AgentAccounts, AgentMeter, AgentRelayPolicy, LiveRoomLimit, type LlmTurnRequest } from "akanjs/service";
import { CrossSiteGuard } from "../signal/CrossSiteGuard";
import { ErrorReporting } from "../signal/errorReporting";
import { AgentRelayAccess, Public } from "../signal/guards";
import { TestFolders } from "../test/testFolders";
import { AkanLib } from "./akanLib";
import { AkanOption } from "./akanOption";
import { AkanServer } from "./akanServer";
import { ClientErrorReport } from "./clientErrorReport";
import { ConfiguredSingletons } from "./configuredSingletons";

const createEnv = (tmp: string) =>
  ({
    workspaceRoot: tmp,
    database: {
      sqlite: {
        filePath: join(tmp, "akan.db"),
        journalMode: "WAL",
        busyTimeoutMs: 1000,
        synchronous: "NORMAL",
        foreignKeys: true,
      },
    },
    solid: {
      filePath: join(tmp, "solid.db"),
      journalMode: "WAL",
      busyTimeoutMs: 1000,
      synchronous: "NORMAL",
      cleanupIntervalMs: 60_000,
      queuePollIntervalMs: 60_000,
      queueLeaseMs: 30_000,
    },
  }) satisfies BackendEnv & { workspaceRoot: string };
const libOf = (option = new AkanOption()) =>
  new AkanLib("serverSingletonsTest", { databases: [], services: [], scalars: [], option });
const request: LlmTurnRequest = { messages: [], tools: [], context: [] };
const turn = AgentMeter.turnOf({ id: "u1" });

describe("AkanServer process-wide settings", () => {
  let tmp = "";
  beforeEach(() => {
    process.env.AKAN_PUBLIC_APP_NAME = "serverSingletons";
    process.env.AKAN_PUBLIC_REPO_NAME = "akan";
    process.env.AKAN_PUBLIC_SERVE_DOMAIN = "example.com";
    process.env.AKAN_PUBLIC_ENV = "local";
    process.env.AKAN_PUBLIC_OPERATION_MODE = "local";
    process.env.SERVER_MODE = "all";
    process.env.NODE_ENV = "test";
  });
  afterEach(async () => {
    ConfiguredSingletons.apply([], createEnv(tmp));
    await TestFolders.remove(tmp);
  });

  test("a second server in the process inherits none of what the first one's options set", async () => {
    tmp = await mkdtemp(join(tmpdir(), "akan-server-singletons-"));
    const quotaChecks: unknown[] = [];
    const usageReports: unknown[] = [];
    const option = new AkanOption()
      .setCrossSite({ allowedOrigins: ["https://partner.example"] })
      .setAgentAccess(Public)
      .setAgentRequestPolicy(() => ({ ...request, system: "first server" }))
      .setAgentQuota((check) => quotaChecks.push(check.account) > 0)
      .setAgentUsage((report) => void usageReports.push(report.account))
      .setAgentAccountResolver((principal) => ({ id: principal }))
      .setLiveRoomLimit({ roomsPerSocket: 3 })
      .setErrorReporter(() => undefined)
      .setClientReport(true);

    new AkanServer("serverSingletons", createEnv(tmp), "all", libOf(option));

    expect(CrossSiteGuard.option()).toEqual({ allowedOrigins: ["https://partner.example"], enabled: true });
    expect(AgentRelayAccess.hasPolicy).toBe(true);
    expect(await AgentRelayPolicy.apply(request, turn)).toMatchObject({ system: "first server" });
    expect(await AgentAccounts.resolve("u1")).toEqual({ id: "u1" });
    await AgentMeter.run({ id: "u1" }, async () => ({ model: "m1" }));
    await Bun.sleep(0);
    expect([quotaChecks, usageReports]).toEqual([[{ id: "u1" }], [{ id: "u1" }]]);
    expect(LiveRoomLimit.roomsPerSocket).toBe(3);
    expect([ErrorReporting.enabled, ClientErrorReport.enabled]).toEqual([true, true]);

    new AkanServer("serverSingletons", createEnv(tmp), "all", libOf());

    expect(CrossSiteGuard.option()).toEqual({ allowedOrigins: [], enabled: true });
    expect(AgentRelayAccess.hasPolicy).toBe(false);
    expect(await AgentRelayPolicy.apply(request, turn)).not.toHaveProperty("system");
    await expect(AgentAccounts.resolve("u1")).rejects.toThrow();
    await AgentMeter.run({ id: "u1" }, async () => ({ model: "m1" }));
    await Bun.sleep(0);
    expect([quotaChecks, usageReports]).toEqual([[{ id: "u1" }], [{ id: "u1" }]]);
    expect(LiveRoomLimit.roomsPerSocket).toBe(LiveRoomLimit.defaultRoomsPerSocket);
    expect([ErrorReporting.enabled, ClientErrorReport.enabled]).toEqual([false, false]);
  });

  test("libs configure in mount order, the later one over the earlier, and an unset option leaves the earlier", async () => {
    tmp = await mkdtemp(join(tmpdir(), "akan-server-singletons-"));
    const shared = new AkanOption().setCrossSite({ allowedOrigins: ["https://lib.example"] }).setAgentAccess(Public);
    const app = new AkanOption().setCrossSite({ allowedOrigins: ["https://app.example"] });

    ConfiguredSingletons.apply([shared, app], createEnv(tmp));

    expect(CrossSiteGuard.option().allowedOrigins).toEqual(["https://app.example"]);
    expect(AgentRelayAccess.hasPolicy).toBe(true);
    expect(new Set(ConfiguredSingletons.all.map(({ name }) => name)).size).toBe(ConfiguredSingletons.all.length);
  });
});
