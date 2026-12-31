import { describe, expect, test } from "bun:test";
import { Logger, RestartSchedule } from "akanjs/common";
import { DevBuildRecovery } from "akanjs/server/artifact/devBuildRecovery";
import type { BuilderMessage, BuildPhase, DevBuildStatus, DevChangeAction } from "akanjs/server/buildContract";
import {
  decideBuilderRssRecycle,
  decideBuilderRssSettle,
  isRssCeilingUnreachable,
  shouldHoldForReturningBuilder,
  shouldWarnBuilderRssCeilingTight,
} from "./builderPolicy";
import {
  buildStatusReplaySequence,
  createBackendBuildStatus,
  hasAnyBuildFailure,
  hasBuildFailureForGeneration,
  shouldKeepBuildFailure,
  shouldMarkBuildPhaseRecovered,
  shouldRelayRecycledFrontendState,
  shouldReplaceLastGoodMessage,
} from "./buildStatusPolicy";
import { DevBuildStatusBoard } from "./devBuildStatusBoard";
import {
  backendRecoveryPolicy,
  normalizeBackendReportedGeneration,
  redisTunnelPolicy,
  shouldQueueBuildStatusReplay,
} from "./devHostState";
import { decideIdleSuspend, resolveIdleSuspendMs } from "./idleSuspendPolicy";
import {
  backendRestartReasonFromMessage,
  mergeBackendRestartReasons,
  mergeInvalidateMessages,
  mergeRestartChanges,
  shouldRefreshConfigOnIdleWake,
  shouldRestartDevHostByDevPlan,
} from "./restartPolicy";

describe("redisTunnelPolicy", () => {
  test.each([
    ["local", "single", "none"],
    ["local", "multiple", "none"],
    ["testing", "single", "optional"],
    ["testing", "multiple", "required"],
    ["testing", "cluster", "required"],
    ["testing", undefined, "required"],
  ] as const)("%s with %s Redis is %s", (environment, databaseMode, expected) => {
    expect(redisTunnelPolicy({ environment, databaseMode })).toBe(expected);
  });
});

const status = (phase: BuildPhase, generation: number, ok: boolean): DevBuildStatus => ({
  generation,
  phase,
  ok,
  files: [],
});

const invalidateWithActions = (actions: DevChangeAction[]): Extract<BuilderMessage, { type: "invalidate" }> => ({
  type: "invalidate",
  kinds: ["code"],
  files: ["/repo/libs/shared/common/foo.ts"],
  generation: 1,
  devPlan: {
    generation: 1,
    files: ["/repo/libs/shared/common/foo.ts"],
    generatedFiles: [],
    roles: ["shared"],
    actions,
    reasonByFile: {},
    metadataFiles: [],
    restartsBackend: actions.includes("restart-backend") && !actions.includes("report-error"),
  },
});

describe("shouldRestartDevHostByDevPlan", () => {
  test("detects explicit restart-dev-host actions", () => {
    expect(shouldRestartDevHostByDevPlan(invalidateWithActions(["restart-dev-host"]))).toBe(true);
  });

  test("leaves the dev host alone when the plan does not restart it", () => {
    expect(shouldRestartDevHostByDevPlan(invalidateWithActions(["restart-backend"]))).toBe(false);
  });
});

describe("backend restart reason helpers", () => {
  test("extracts restart roles and generation from devPlan", () => {
    const message = invalidateWithActions(["restart-backend"]);
    const devPlan = message.devPlan;
    if (!devPlan) throw new Error("devPlan expected");
    message.devPlan = {
      ...devPlan,
      roles: ["client", "shared", "barrel", "css"],
      generation: 7,
    };

    expect(backendRestartReasonFromMessage(message)).toEqual({
      generation: 7,
      files: ["/repo/libs/shared/common/foo.ts"],
      roles: ["shared", "barrel"],
    });
  });

  test("merges debounced restart reasons without losing latest generation", () => {
    expect(
      mergeBackendRestartReasons(
        { generation: 12, files: ["/repo/b.ts", "/repo/a.ts"], roles: ["server"] },
        { generation: 13, files: ["/repo/b.ts", "/repo/c.ts"], roles: ["barrel", "shared"] },
      ),
    ).toEqual({
      generation: 13,
      files: ["/repo/a.ts", "/repo/b.ts", "/repo/c.ts"],
      roles: ["server", "shared", "barrel"],
    });
  });

  test("keeps newer pending generation when an older reason is merged later", () => {
    expect(
      mergeBackendRestartReasons(
        { generation: 14, files: ["/repo/newer.ts"], roles: ["shared"] },
        { generation: 13, files: ["/repo/older.ts"], roles: ["server"] },
      ).generation,
    ).toBe(14);
  });
});

describe("last-good frontend helpers", () => {
  const pagesUpdated = (
    generation: number | undefined,
    buildId: number,
  ): Extract<BuilderMessage, { type: "pages-updated" }> => ({
    type: "pages-updated",
    data: {
      bundlePath: `/tmp/pages-${buildId}.js`,
      buildId,
      generation,
      changedFiles: [],
    },
  });

  test("accepts newer successful pages payloads", () => {
    expect(shouldReplaceLastGoodMessage(pagesUpdated(10, 1), pagesUpdated(11, 2))).toBe(true);
  });

  test("rejects stale successful pages payloads", () => {
    expect(shouldReplaceLastGoodMessage(pagesUpdated(11, 2), pagesUpdated(10, 1))).toBe(false);
  });
});

describe("holding requests for a returning builder", () => {
  test("holds while the builder is on its way back", () => {
    expect(shouldHoldForReturningBuilder({ status: "restarting", heldCount: 0 })).toBe(true);
    expect(shouldHoldForReturningBuilder({ status: "starting", heldCount: 3 })).toBe(true);
  });

  test("holds through the drain too, not only after the process is gone", () => {
    expect(shouldHoldForReturningBuilder({ status: "recycling", heldCount: 0 })).toBe(true);
  });

  test("fails immediately when nothing is bringing the builder back", () => {
    expect(shouldHoldForReturningBuilder({ status: "stopped", heldCount: 0 })).toBe(false);
  });

  test("stops holding once the queue is full", () => {
    expect(shouldHoldForReturningBuilder({ status: "restarting", heldCount: 3, limit: 4 })).toBe(true);
    expect(shouldHoldForReturningBuilder({ status: "restarting", heldCount: 4, limit: 4 })).toBe(false);
  });
});

describe("builder rss recycle", () => {
  const ceiling = 1_200 * 1024 * 1024;
  const decide = (over: Partial<Parameters<typeof decideBuilderRssRecycle>[0]>) =>
    decideBuilderRssRecycle({
      rssBytes: ceiling + 1,
      ceilingBytes: ceiling,
      buildFailed: false,
      msSinceLastRecycle: null,
      ...over,
    });

  test("recycles an idle builder that crossed the ceiling", () => {
    expect(decide({})).toBe("recycle");
  });

  test("leaves a builder under the ceiling alone", () => {
    expect(decide({ rssBytes: ceiling - 1 })).toBe("below-ceiling");
  });

  test("does nothing when no ceiling is configured", () => {
    expect(decide({ ceilingBytes: null })).toBe("unbounded");
  });

  test("defers while the current generation has a failing build", () => {
    expect(decide({ buildFailed: true })).toBe("build-failed");
  });

  test("refuses a second recycle inside the minimum interval", () => {
    expect(decide({ msSinceLastRecycle: 5_000 })).toBe("too-soon");
    expect(decide({ msSinceLastRecycle: 31_000 })).toBe("recycle");
    expect(decide({ msSinceLastRecycle: 5_000, minIntervalMs: 1_000 })).toBe("recycle");
  });

  test("mentions a tight ceiling rather than acting on it", () => {
    expect(shouldWarnBuilderRssCeilingTight(1)).toBe(false);
    expect(shouldWarnBuilderRssCeilingTight(2)).toBe(true);
    expect(shouldWarnBuilderRssCeilingTight(1, 1)).toBe(true);
  });

  test("gives up only when a fresh builder is already over the ceiling", () => {
    expect(isRssCeilingUnreachable(ceiling + 1, ceiling)).toBe(true);
    expect(isRssCeilingUnreachable(ceiling - 1, ceiling)).toBe(false);
    expect(isRssCeilingUnreachable(null, ceiling)).toBe(false);
    expect(isRssCeilingUnreachable(ceiling + 1, null)).toBe(false);
  });

  describe("settle check before committing", () => {
    test("waits when the builder is only modestly over the ceiling", () => {
      expect(decideBuilderRssSettle({ rssBytes: 522, ceilingBytes: 400 })).toBe("wait-and-recheck");
      expect(decideBuilderRssSettle({ rssBytes: 401, ceilingBytes: 400 })).toBe("wait-and-recheck");
    });

    test("recycles immediately once far enough past the ceiling", () => {
      expect(decideBuilderRssSettle({ rssBytes: 600, ceilingBytes: 400 })).toBe("recycle-now");
      expect(decideBuilderRssSettle({ rssBytes: 900, ceilingBytes: 400 })).toBe("recycle-now");
      expect(decideBuilderRssSettle({ rssBytes: 500, ceilingBytes: 400, hardMultiple: 1.2 })).toBe("recycle-now");
    });
  });
});
describe("dev idle suspend", () => {
  const decide = (over: Partial<Parameters<typeof decideIdleSuspend>[0]> = {}) =>
    decideIdleSuspend({
      enabled: true,
      suspended: false,
      builderReady: true,
      backendReady: true,
      buildFailed: false,
      restartPending: false,
      msSinceWake: null,
      ...over,
    });

  test("suspends an idle dev server whose builder and backend are both up", () => {
    expect(decide()).toBe("suspend");
  });

  test("keeps build capacity while anything is still in motion", () => {
    expect(decide({ enabled: false })).toBe("disabled");
    expect(decide({ suspended: true })).toBe("already-suspended");
    expect(decide({ builderReady: false })).toBe("builder-not-ready");
    expect(decide({ backendReady: false })).toBe("backend-not-ready");
    expect(decide({ restartPending: true })).toBe("restart-pending");
  });

  test("never suspends on a red build", () => {
    expect(decide({ buildFailed: true })).toBe("build-failed");
  });

  test("enforces a minimum uptime after a wake so it cannot flap", () => {
    expect(decide({ msSinceWake: 5_000 })).toBe("too-soon");
    expect(decide({ msSinceWake: 31_000 })).toBe("suspend");
    expect(decide({ msSinceWake: 5_000, minUptimeMs: 1_000 })).toBe("suspend");
  });

  test("defaults to on and treats any non-positive value as off", () => {
    expect(resolveIdleSuspendMs(undefined)).toBe(300_000);
    expect(resolveIdleSuspendMs("")).toBe(300_000);
    expect(resolveIdleSuspendMs("0")).toBeNull();
    expect(resolveIdleSuspendMs("-1")).toBeNull();
    expect(resolveIdleSuspendMs("not-a-number")).toBeNull();
    expect(resolveIdleSuspendMs("1500")).toBe(1_500);
  });

  test("blocks a suspend on a failure in any phase but a route's, not just the newest generation", () => {
    expect(hasAnyBuildFailure(new Map())).toBe(false);
    expect(hasAnyBuildFailure(new Map([["route", status("route", 1, false)]]))).toBe(false);
    expect(hasAnyBuildFailure(new Map([["scan", status("scan", 1, true)]]))).toBe(false);
    expect(
      hasAnyBuildFailure(
        new Map([
          ["scan", status("scan", 1, true)],
          ["pages", status("pages", 1, false)],
        ]),
      ),
    ).toBe(true);
  });

  test("routes a config change made while suspended through the dev host restart", () => {
    expect(shouldRefreshConfigOnIdleWake(null)).toBe(false);
    expect(shouldRefreshConfigOnIdleWake({ files: ["/repo/apps/demo/ui/A.tsx"], kinds: new Set(["code"]) })).toBe(
      false,
    );
    expect(
      shouldRefreshConfigOnIdleWake({
        files: ["/repo/apps/demo/akan.config.ts"],
        kinds: new Set(["config", "code"]),
      }),
    ).toBe(true);
  });
});

describe("recycled builder state announcements", () => {
  const pages = (bundlePath: string): Extract<BuilderMessage, { type: "pages-updated" }> => ({
    type: "pages-updated",
    data: { bundlePath, buildId: 7, generation: 3, changedFiles: [], reason: "builder-recycle" },
  });
  const css = (cssUrl: string): Extract<BuilderMessage, { type: "css-updated" }> => ({
    type: "css-updated",
    data: {
      cssAssets: { "": { cssUrl, cssRelPath: cssUrl.slice(1) } },
      cssBase64ByUrl: { [cssUrl]: "" },
      generation: 3,
      changedFiles: [],
      reason: "builder-recycle",
    },
  });

  test("suppresses an unchanged pages announcement and relays a moved one", () => {
    expect(shouldRelayRecycledFrontendState(pages("/a/pages-abc.js"), pages("/a/pages-abc.js"))).toBe(false);
    expect(shouldRelayRecycledFrontendState(pages("/a/pages-abc.js"), pages("/a/pages-def.js"))).toBe(true);
  });

  test("suppresses an unchanged css announcement and relays a moved one", () => {
    expect(shouldRelayRecycledFrontendState(css("/_akan/styles/root-abc.css"), css("/_akan/styles/root-abc.css"))).toBe(
      false,
    );
    expect(shouldRelayRecycledFrontendState(css("/_akan/styles/root-abc.css"), css("/_akan/styles/root-def.css"))).toBe(
      true,
    );
  });

  test("relays when the backend has no state of that kind yet", () => {
    expect(shouldRelayRecycledFrontendState(undefined, pages("/a/pages-abc.js"))).toBe(true);
    expect(shouldRelayRecycledFrontendState(css("/_akan/styles/root-abc.css"), pages("/a/pages-abc.js"))).toBe(true);
  });
});

describe("build status helpers", () => {
  test("tracks recovery by phase without unrelated phases masking failures", () => {
    const previousByPhase = new Map<DevBuildStatus["phase"], DevBuildStatus>([
      ["pages", status("pages", 10, false)],
      ["css", status("css", 11, true)],
    ]);

    expect(shouldMarkBuildPhaseRecovered(previousByPhase, status("css", 12, true))).toBe(false);
    expect(shouldMarkBuildPhaseRecovered(previousByPhase, status("pages", 12, true))).toBe(true);
  });

  test("an ok of the failure's own generation neither recovers nor replaces it, except a backend's", () => {
    const previousByPhase = new Map<DevBuildStatus["phase"], DevBuildStatus>([
      ["ssr", status("ssr", 7, false)],
      ["backend", status("backend", 7, false)],
    ]);
    expect(shouldMarkBuildPhaseRecovered(previousByPhase, status("ssr", 7, true))).toBe(false);
    expect(shouldKeepBuildFailure(previousByPhase, status("ssr", 7, true))).toBe(true);
    expect(shouldKeepBuildFailure(previousByPhase, status("ssr", 8, true))).toBe(false);
    expect(shouldKeepBuildFailure(previousByPhase, status("ssr", 7, false))).toBe(false);
    expect(shouldMarkBuildPhaseRecovered(previousByPhase, status("backend", 7, true))).toBe(true);
  });

  test("the same route built again recovers at the failure's generation or later, and another route's ok never does", () => {
    const routeA = (ok: boolean, generation = 4) => ({ ...status("route", generation, ok), scope: "/:lang/a" });
    const routeB = (ok: boolean, generation = 4) => ({ ...status("route", generation, ok), scope: "/:lang/b" });
    const previousByPhase = new Map<DevBuildStatus["phase"], DevBuildStatus>([["route", routeA(false)]]);
    expect(shouldMarkBuildPhaseRecovered(previousByPhase, routeA(true))).toBe(true);
    expect(shouldKeepBuildFailure(previousByPhase, routeA(true))).toBe(false);
    expect(shouldMarkBuildPhaseRecovered(previousByPhase, routeB(true))).toBe(false);
    expect(shouldKeepBuildFailure(previousByPhase, routeB(true))).toBe(true);
    expect(shouldMarkBuildPhaseRecovered(previousByPhase, routeB(true, 5))).toBe(false);
    expect(shouldMarkBuildPhaseRecovered(previousByPhase, routeA(true, 5))).toBe(true);
    expect(shouldKeepBuildFailure(previousByPhase, routeA(true, 3))).toBe(true);
  });

  test("a builder that came back clears no config change still on hold, or one that failed to apply", () => {
    const previousByPhase = new Map<DevBuildStatus["phase"], DevBuildStatus>([["scan", status("scan", 42, false)]]);
    expect(shouldMarkBuildPhaseRecovered(previousByPhase, status("scan", 42, true))).toBe(false);
    expect(shouldMarkBuildPhaseRecovered(previousByPhase, status("scan", 43, true))).toBe(true);
  });

  test("creates backend build-status payloads for lifecycle test hooks", () => {
    expect(
      createBackendBuildStatus({
        generation: 14,
        ok: false,
        files: ["/repo/libs/shared/common/foo.ts"],
        message: "Backend exited unexpectedly",
      }),
    ).toEqual({
      generation: 14,
      phase: "backend",
      ok: false,
      files: ["/repo/libs/shared/common/foo.ts"],
      message: "Backend exited unexpectedly",
    });
  });

  test("marks backend phase recovered independently", () => {
    const previousByPhase = new Map<DevBuildStatus["phase"], DevBuildStatus>([
      ["backend", createBackendBuildStatus({ generation: 15, ok: false, message: "Backend exited" })],
      ["pages", status("pages", 16, false)],
    ]);

    expect(shouldMarkBuildPhaseRecovered(previousByPhase, createBackendBuildStatus({ generation: 15, ok: true }))).toBe(
      true,
    );
  });

  test("keeps backend failure and recovery statuses ordered for backend replay", () => {
    const failed = createBackendBuildStatus({ generation: 15, ok: false, message: "Backend exited" });
    const recovered = createBackendBuildStatus({ generation: 15, ok: true, message: "Backend ready" });
    const latestByPhase = new Map<DevBuildStatus["phase"], DevBuildStatus>([["backend", recovered]]);

    expect(shouldQueueBuildStatusReplay(false, 0)).toBe(true);
    expect(shouldQueueBuildStatusReplay(true, 1)).toBe(true);
    expect(shouldQueueBuildStatusReplay(true, 0)).toBe(false);
    expect(buildStatusReplaySequence([failed, recovered], latestByPhase).slice(0, 2)).toEqual([failed, recovered]);
  });
});
describe("a backend that comes back", () => {
  const failTimes = (board: DevBuildStatusBoard, times: number) =>
    Array.from({ length: times }, () => board.recordBackend({ ok: false, message: "Backend exited unexpectedly" })).at(
      -1,
    );

  test("recovers its failure though the save that started it has a lower generation", () => {
    const board = new DevBuildStatusBoard(new Logger("test"));
    const failed = failTimes(board, 6);
    const ready = board.recordBackend({ generation: 2, ok: true, files: ["/repo/main.ts"], message: "Backend ready" });

    expect(ready).toMatchObject({ ok: true, generation: failed?.generation, files: ["/repo/main.ts"] });
    expect(board.phase("backend")).toEqual(ready);
    expect(board.failing).toBe(false);
    expect(DevBuildRecovery.recovers(failed, ready)).toBe(true);
    expect(failTimes(board, 1)?.generation).toBe(7);
    expect(board.failing).toBe(true);
  });

  test("leaves the failures of the other phases, and keeps the save's own generation when nothing failed", () => {
    const board = new DevBuildStatusBoard(new Logger("test"));
    expect(board.recordBackend({ generation: 2, ok: true }).generation).toBe(2);
    board.record(status("pages", 9, false));
    failTimes(board, 1);
    board.recordBackend({ generation: 2, ok: true });

    expect(board.phase("pages")?.ok).toBe(false);
    expect(board.phase("backend")?.ok).toBe(true);
  });
});

describe("backend recovery abandonment", () => {
  test("backs off from 1s and gives up after five failed restarts in a row", () => {
    const recovery = new RestartSchedule(backendRecoveryPolicy);
    const delays = [1, 2, 3, 4].map(() => recovery.next());
    expect(recovery.exhausted).toBe(false);
    delays.push(recovery.next());
    expect(delays).toEqual([1_000, 2_000, 4_000, 8_000, 16_000]);
    expect(recovery.exhausted).toBe(true);
    recovery.reset();
    expect(recovery.exhausted).toBe(false);
  });
});

describe("hasBuildFailureForGeneration", () => {
  test("detects a failing phase recorded for the same generation", () => {
    const statusByPhase = new Map<DevBuildStatus["phase"], DevBuildStatus>([
      ["csr", status("csr", 3, false)],
      ["barrel", status("barrel", 3, true)],
    ]);
    expect(hasBuildFailureForGeneration(statusByPhase, 3)).toBe(true);
  });

  test("ignores stale failures from earlier generations", () => {
    const statusByPhase = new Map<DevBuildStatus["phase"], DevBuildStatus>([
      ["csr", status("csr", 3, false)],
      ["barrel", status("barrel", 4, true)],
    ]);
    expect(hasBuildFailureForGeneration(statusByPhase, 4)).toBe(false);
  });

  test("leaves a route's failure out: nothing a replacement builder boots builds a route", () => {
    const statusByPhase = new Map<DevBuildStatus["phase"], DevBuildStatus>([["route", status("route", 42, false)]]);
    expect(hasBuildFailureForGeneration(statusByPhase, 42)).toBe(false);
  });

  test("leaves a backend's failure out: its number is the host's own count, and no save's", () => {
    const statusByPhase = new Map<DevBuildStatus["phase"], DevBuildStatus>([["backend", status("backend", 2, false)]]);
    expect(hasBuildFailureForGeneration(statusByPhase, 2)).toBe(false);
  });

  test("treats unknown generations and green boards as healthy", () => {
    const statusByPhase = new Map<DevBuildStatus["phase"], DevBuildStatus>([["csr", status("csr", 3, false)]]);
    expect(hasBuildFailureForGeneration(statusByPhase, undefined)).toBe(false);
    expect(hasBuildFailureForGeneration(new Map(), 3)).toBe(false);
  });
});

describe("mergeInvalidateMessages", () => {
  const invalidate = (
    generation: number,
    files: string[],
    actions: DevChangeAction[],
  ): Extract<BuilderMessage, { type: "invalidate" }> => ({
    type: "invalidate",
    kinds: ["code"],
    files,
    generation,
    devPlan: {
      generation,
      files,
      generatedFiles: [],
      roles: ["shared"],
      actions,
      reasonByFile: { [files[0] ?? "/repo/a.ts"]: ["shared-path"] },
      metadataFiles: [],
      restartsBackend: actions.includes("restart-backend"),
    },
  });

  test("unions files, kinds, and actions while keeping the latest generation", () => {
    const merged = mergeInvalidateMessages(
      invalidate(3, ["/repo/b.ts", "/repo/a.ts"], ["restart-dev-host"]),
      invalidate(5, ["/repo/c.ts"], ["rebuild-client"]),
    );

    expect(merged.generation).toBe(5);
    expect(merged.files).toEqual(["/repo/a.ts", "/repo/b.ts", "/repo/c.ts"]);
    expect(merged.devPlan.generation).toBe(5);
    expect(merged.devPlan.actions).toEqual(["rebuild-client", "restart-dev-host"]);
  });

  test("merges per-file reasons without duplicating entries", () => {
    const current = invalidate(3, ["/repo/a.ts"], ["restart-dev-host"]);
    const next = invalidate(4, ["/repo/a.ts"], ["restart-dev-host"]);
    const nextPlan = next.devPlan;
    if (!nextPlan) throw new Error("devPlan expected");
    nextPlan.reasonByFile["/repo/a.ts"] = ["server-client-overlap", "shared-path"];

    const merged = mergeInvalidateMessages(current, next);
    expect(merged.devPlan.reasonByFile["/repo/a.ts"]).toEqual(["server-client-overlap", "shared-path"]);
  });

  test("keeps every metadata file, and restarts the backend when either save does and neither failed its sync", () => {
    const signal = { ...invalidate(3, ["/repo/a.signal.ts"], ["restart-backend"]) };
    signal.devPlan = { ...signal.devPlan, metadataFiles: ["/repo/a.signal.ts"] };
    const client = invalidate(4, ["/repo/b.tsx"], ["rebuild-client"]);
    expect(mergeInvalidateMessages(signal, client).devPlan).toMatchObject({
      metadataFiles: ["/repo/a.signal.ts"],
      restartsBackend: true,
    });
    const failed = invalidate(5, ["/repo/c.ts"], ["report-error"]);
    expect(mergeInvalidateMessages(signal, failed).devPlan.restartsBackend).toBe(false);
  });
});

describe("mergeRestartChanges", () => {
  test("unions kinds and files, keeps the latest generation, and leaves an unknown one unknown", () => {
    expect(
      mergeRestartChanges(
        { kinds: ["config"], files: ["/repo/b.ts"] },
        { kinds: ["code", "config"], files: ["/repo/a.ts", "/repo/b.ts"], generation: 4 },
      ),
    ).toEqual({ kinds: ["code", "config"], files: ["/repo/a.ts", "/repo/b.ts"], generation: 4 });
    expect(mergeRestartChanges({ kinds: ["config"], files: [] }, { kinds: ["config"], files: [] }).generation).toBe(
      undefined,
    );
  });
});

describe("normalizeBackendReportedGeneration", () => {
  test("drops the gateway's unknown-generation sentinel", () => {
    expect(normalizeBackendReportedGeneration(-1)).toBeUndefined();
  });

  test("keeps real generations including zero", () => {
    expect(normalizeBackendReportedGeneration(0)).toBe(0);
    expect(normalizeBackendReportedGeneration(7)).toBe(7);
  });
});
