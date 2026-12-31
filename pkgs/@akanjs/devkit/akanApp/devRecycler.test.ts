import { describe, expect, test } from "bun:test";
import type { Logger } from "akanjs/common";
import type { BuilderMessage, DevBuildStatus } from "akanjs/server/buildContract";
import type { App } from "../command";
import type { BackendImportGraph } from "./BackendImportGraph";
import type { BuilderGap } from "./builderGap";
import type { BuilderRssRecycler } from "./builderRssRecycler";
import type { DevBackend } from "./devBackend";
import type { DevBuilder } from "./devBuilder";
import type { DevBuildStatusBoard } from "./devBuildStatusBoard";
import type { DevMetadataRestart } from "./devMetadataRestart";
import { DevRecycler } from "./devRecycler";
import type { InstallWait } from "./installWait";

const logger = { verbose: () => undefined, warn: () => undefined, info: () => undefined } as unknown as Logger;

const restartDevHost = {
  type: "invalidate",
  kinds: ["code"],
  files: ["/repo/libs/shared/common/foo.ts"],
  generation: 7,
  devPlan: {
    generation: 7,
    files: ["/repo/libs/shared/common/foo.ts"],
    generatedFiles: [],
    roles: ["config"],
    actions: ["restart-dev-host"],
    reasonByFile: {},
    metadataFiles: [],
    restartsBackend: false,
  },
} as unknown as Extract<BuilderMessage, { type: "invalidate" }>;

describe("DevRecycler", () => {
  test("defers a dev-host restart while its generation's build is failing", async () => {
    const recorded: DevBuildStatus[] = [];
    const queued: DevBuildStatus[] = [];
    const touched: string[] = [];
    const recycler = new DevRecycler({} as App, {
      env: {},
      logger,
      isStopping: () => false,
      graph: {} as BackendImportGraph,
      statuses: {
        failedAt: (generation: number) => generation === 7,
        record: (status: DevBuildStatus) => recorded.push(status),
      } as unknown as DevBuildStatusBoard,
      backend: {
        sendOrQueueStatus: (status: DevBuildStatus) => queued.push(status),
        send: () => touched.push("backend.send"),
        scheduleRestart: () => touched.push("backend.scheduleRestart"),
        stop: () => touched.push("backend.stop"),
      } as unknown as DevBackend,
      builder: {
        stop: () => touched.push("builder.stop"),
        start: () => touched.push("builder.start"),
      } as unknown as DevBuilder,
      gap: {} as BuilderGap,
      rss: { rearm: () => undefined } as unknown as BuilderRssRecycler,
      metadata: { defers: () => false } as unknown as DevMetadataRestart,
      installs: {} as InstallWait,
    });

    await recycler.handleInvalidate(restartDevHost);

    expect(recycler.pending).toBe(true);
    expect(touched).toEqual([]);
    expect(recorded).toHaveLength(1);
    expect(queued).toEqual(recorded);
    expect(recorded[0]).toMatchObject({ generation: 7, phase: "scan", ok: false, files: restartDevHost.files });
  });

  describe("a save restarts the backend by what the backend imports", () => {
    const save = (plan: { actions?: string[]; restartsBackend?: boolean; kinds?: string[] } = {}) =>
      ({
        type: "invalidate",
        kinds: plan.kinds ?? ["code"],
        files: ["/repo/apps/demo/lib/st.ts"],
        generation: 3,
        devPlan: {
          generation: 3,
          files: ["/repo/apps/demo/lib/st.ts"],
          generatedFiles: [],
          roles: ["shared"],
          actions: plan.actions ?? ["rebuild-client", "restart-backend"],
          reasonByFile: {},
          metadataFiles: [],
          restartsBackend: plan.restartsBackend ?? true,
        },
      }) as unknown as Extract<BuilderMessage, { type: "invalidate" }>;
    const handled = async (touched: string[] | null, message = save()) => {
      const calls: string[] = [];
      const recycler = new DevRecycler({} as App, {
        env: {},
        logger,
        isStopping: () => false,
        graph: { touchedBy: async () => touched } as unknown as BackendImportGraph,
        statuses: {} as DevBuildStatusBoard,
        backend: {
          send: () => calls.push("send"),
          scheduleRestart: () => calls.push("restart"),
        } as unknown as DevBackend,
        builder: {} as DevBuilder,
        gap: {} as BuilderGap,
        rss: { rearm: () => undefined } as unknown as BuilderRssRecycler,
        metadata: { defers: () => false } as unknown as DevMetadataRestart,
        installs: {} as InstallWait,
      });
      await recycler.handleInvalidate(message);
      return calls;
    };

    test("restarts for a file in the backend's import graph", async () => {
      expect(await handled(["/repo/apps/demo/lib/st.ts"])).toEqual(["restart"]);
    });

    test("leaves the backend running for a file it does not import, whatever the file's path says", async () => {
      expect(await handled([])).toEqual(["send"]);
    });

    test("falls back to the path rule when no graph was ever scanned", async () => {
      expect(await handled(null)).toEqual(["restart"]);
      expect(await handled(null, save({ restartsBackend: false }))).toEqual(["send"]);
    });

    test("never restarts for a batch whose generated-index sync failed, or for css alone", async () => {
      const failed = save({ actions: ["report-error", "restart-backend"], restartsBackend: false });
      expect(await handled(["/repo/apps/demo/lib/st.ts"], failed)).toEqual(["send"]);
      expect(await handled(["/repo/apps/demo/lib/st.ts"], save({ kinds: ["css"] }))).toEqual(["send"]);
    });
  });
});
