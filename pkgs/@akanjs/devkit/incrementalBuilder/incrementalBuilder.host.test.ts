import { afterEach, beforeEach, describe, expect, jest, mock, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CSR_DEV_PATCHING_MARKER, SSR_DEV_DIRNAME } from "akanjs/server/hmr/csrDevManifest";
import { MemoryLimit } from "akanjs/server/memoryLimit";
import { TestFolders } from "../test/testHelpers";
import { IncrementalBuilderHost } from "./incrementalBuilder.host";

const originalSpawn = Bun.spawn;

const wait = (ms: number) => jest.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
  (Bun as unknown as { spawn: typeof Bun.spawn }).spawn = originalSpawn;
  mock.restore();
});

interface SpawnRecord {
  proc: { pid: number; send: ReturnType<typeof mock>; kill: ReturnType<typeof mock>; killed: boolean };
  options: { ipc?: (message: unknown) => void; onExit?: () => void; env?: Record<string, string> };
}

const mockSpawns = (): SpawnRecord[] => {
  const spawns: SpawnRecord[] = [];
  (Bun as unknown as { spawn: typeof Bun.spawn }).spawn = mock((_, options) => {
    const proc = { pid: 10_000 + spawns.length, send: mock(), kill: mock(), killed: false };
    spawns.push({ proc, options: options as SpawnRecord["options"] });
    return proc as never;
  }) as never;
  return spawns;
};

const createHost = (onMessage: (message: unknown) => void = () => undefined) =>
  new IncrementalBuilderHost({ app: { cwdPath: "/tmp/app" } as never, entry: "/tmp/builder.ts", env: {}, onMessage });

const startRecordingHost = () => {
  const spawns = mockSpawns();
  const messages: unknown[] = [];
  const host = createHost((message) => messages.push(message));
  host.start();
  spawns[0]?.options.ipc?.({ type: "builder-ready" });
  return { spawns, messages, host };
};

describe("IncrementalBuilderHost", () => {
  test("tells its starter the boot artifact is built, ahead of ready, and relays nothing for it", () => {
    const spawns = mockSpawns();
    const messages: unknown[] = [];
    const onBaseBuilt = mock();
    const host = createHost((message) => messages.push(message));

    host.start({ onBaseBuilt });
    spawns[0]?.options.ipc?.({ type: "base-built", phaseMs: { pages: 5, total: 9 } });

    expect(onBaseBuilt).toHaveBeenCalledWith({ pages: 5, total: 9 });
    expect(host.status).toBe("starting");
    expect(messages).toEqual([]);

    host.stop();
  });

  test("restarts after a ready builder exits", async () => {
    const spawns = mockSpawns();

    const onReady = mock();
    const onRestartReady = mock();
    const host = createHost();

    host.start({ onReady, onRestartReady });
    spawns[0]?.options.ipc?.({ type: "builder-ready" });
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(host.status).toBe("ready");

    spawns[0]?.options.onExit?.();
    expect(host.status).toBe("restarting");
    expect(host.send({ type: "build-route", id: 1, routeId: "a", seeds: [], knownEntries: [] })).toBe(false);

    await wait(1_050);
    expect(spawns).toHaveLength(2);
    spawns[1]?.options.ipc?.({ type: "builder-ready" });
    expect(onRestartReady).toHaveBeenCalledTimes(1);
    expect(host.status).toBe("ready");

    host.stop();
  });

  test("a stop while a restart is pending leaves the builder down once the delay passes", async () => {
    const { spawns, host } = startRecordingHost();
    spawns[0]?.options.onExit?.();
    expect(host.status).toBe("restarting");

    host.stop();
    await wait(1_050);
    expect(spawns).toHaveLength(1);
    expect(host.status).toBe("stopped");
  });

  test("a builder that crashes again after coming back ready waits the first delay again", async () => {
    const { spawns, host } = startRecordingHost();
    spawns[0]?.options.onExit?.();
    await wait(1_050);
    expect(spawns).toHaveLength(2);

    spawns[1]?.options.ipc?.({ type: "builder-ready" });
    spawns[1]?.options.onExit?.();
    await wait(1_050);
    expect(spawns).toHaveLength(3);

    host.stop();
  });

  test("recycles a ready builder gracefully and replaces it immediately", async () => {
    const spawns = mockSpawns();
    const onRestartReady = mock();
    const host = createHost();

    host.start({ onRestartReady });
    spawns[0]?.options.ipc?.({ type: "builder-ready" });
    expect(spawns[0]?.options.env?.AKAN_BUILDER_ANNOUNCE_BOOT).toBeUndefined();

    const reason = "rss=1300MiB>=1200MiB after 3 build(s)";
    expect(host.recycle(reason)).toBe(true);
    expect(spawns[0]?.proc.send).toHaveBeenCalledWith({ type: "builder-shutdown", reason });
    expect(spawns[0]?.proc.kill).not.toHaveBeenCalled();
    expect(host.recycle("second request")).toBe(false);

    expect(host.status).toBe("recycling");
    expect(host.send({ type: "build-route", id: 9, routeId: "z", seeds: [], knownEntries: [] })).toBe(false);
    expect(spawns[0]?.proc.send).toHaveBeenCalledTimes(1);

    spawns[0]?.options.onExit?.();
    expect(spawns).toHaveLength(2);
    expect(spawns[1]?.options.env?.AKAN_BUILDER_ANNOUNCE_BOOT).toBe("1");
    spawns[1]?.options.ipc?.({ type: "builder-ready" });
    expect(onRestartReady).toHaveBeenCalledTimes(1);
    expect(host.status).toBe("ready");

    // After a crash as well: a save it was building, or one made since, is in the replacement's boot build alone.
    spawns[1]?.options.onExit?.();
    expect(spawns).toHaveLength(2);
    await wait(1_050);
    expect(spawns).toHaveLength(3);
    expect(spawns[2]?.options.env?.AKAN_BUILDER_ANNOUNCE_BOOT).toBe("1");

    host.stop();
  });

  test("fails the requests a departing builder never answered", async () => {
    const { spawns, messages, host } = startRecordingHost();
    expect(host.send({ type: "build-route", id: 1, routeId: "a", seeds: [], knownEntries: [] })).toBe(true);
    expect(host.send({ type: "build-csr", id: 2, reason: "device webview" })).toBe(true);
    expect(host.send({ type: "build-graph", id: 4 })).toBe(true);
    // Answered before the exit, so this one must not be failed again afterwards.
    expect(host.send({ type: "build-route", id: 3, routeId: "c", seeds: [], knownEntries: [] })).toBe(true);
    spawns[0]?.options.ipc?.({ type: "build-route-res", id: 3, ok: true, data: { routeId: "c" } });
    messages.length = 0;

    host.recycle("rss=1300MiB>=1200MiB after 3 build(s)");
    spawns[0]?.options.onExit?.();

    expect(messages).toEqual([
      {
        type: "build-route-res",
        id: 1,
        ok: false,
        error: "builder exited to release bundler memory before answering; reload to retry",
        kind: "unavailable",
      },
      {
        type: "build-csr-res",
        id: 2,
        ok: false,
        error: "builder exited to release bundler memory before answering; reload to retry",
        kind: "unavailable",
      },
      {
        type: "build-graph-res",
        id: 4,
        ok: false,
        error: "builder exited to release bundler memory before answering; reload to retry",
        kind: "unavailable",
      },
    ]);

    // The replacement owes nothing, so its own exit stays quiet.
    spawns[1]?.options.ipc?.({ type: "builder-ready" });
    messages.length = 0;
    spawns[1]?.options.onExit?.();
    expect(messages).toEqual([]);
    await wait(1_050);

    host.stop();
  });

  test("names a crash rather than a recycle, and answers on stop too", async () => {
    const { spawns, messages, host } = startRecordingHost();
    host.send({ type: "build-route", id: 1, routeId: "a", seeds: [], knownEntries: [] });
    messages.length = 0;
    spawns[0]?.options.onExit?.();
    expect(messages).toEqual([
      {
        type: "build-route-res",
        id: 1,
        ok: false,
        error: "builder exited unexpectedly before answering; reload once it is back",
        kind: "unavailable",
      },
    ]);

    await wait(1_050);
    spawns[1]?.options.ipc?.({ type: "builder-ready" });
    messages.length = 0;
    expect(host.send({ type: "build-route", id: 2, routeId: "b", seeds: [], knownEntries: [] })).toBe(true);
    host.stop();
    expect(messages).toEqual([
      { type: "build-route-res", id: 2, ok: false, error: "builder was stopped before answering", kind: "unavailable" },
    ]);
  });

  test("only recycles a builder that is ready", () => {
    const spawns = mockSpawns();
    const host = createHost();

    host.start();
    expect(host.recycle("while still booting")).toBe(false);
    expect(spawns[0]?.proc.send).not.toHaveBeenCalled();

    host.stop();
    expect(host.recycle("after stop")).toBe(false);
  });

  test("a patcher a crash turned off stays off in the host that replaces this one", async () => {
    const cwdPath = await mkdtemp(path.join(os.tmpdir(), "akan-builder-patcher-"));
    try {
      const spawns = mockSpawns();
      const app = { cwdPath } as never;
      const host = new IncrementalBuilderHost({ app, entry: "/tmp/builder.ts", env: {}, onMessage: () => undefined });
      host.start();
      spawns[0]?.options.ipc?.({ type: "builder-ready" });
      const marker = path.join(cwdPath, ".akan/artifact", SSR_DEV_DIRNAME, CSR_DEV_PATCHING_MARKER);
      await Bun.write(marker, "");
      spawns[0]?.options.onExit?.();
      await wait(1_050);
      expect(spawns[1]?.options.env?.AKAN_DEV_CSR_PATCHER).toBe("off");
      expect(host.patcherOff).toBe(true);
      host.stop();
      const next = new IncrementalBuilderHost({
        app,
        entry: "/tmp/builder.ts",
        env: {},
        onMessage: () => undefined,
        patcherOff: host.patcherOff,
      });
      next.start();
      expect(spawns[2]?.options.env?.AKAN_DEV_CSR_PATCHER).toBe("off");
      next.stop();
    } finally {
      await TestFolders.remove(cwdPath);
    }
  });
});

describe("IncrementalBuilderHost.maxRssBytes", () => {
  const withEnv = (values: Record<string, string | undefined>, fn: () => void) => {
    const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
    try {
      for (const [key, value] of Object.entries(values)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      fn();
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  };

  // Skipped under a cgroup `memory.max`, which `resolveMaxRssBytes` derives the ceiling from instead.
  test.skipIf(MemoryLimit.readCgroupBytes() !== null)("defaults to a dev ceiling well above a fresh boot", () => {
    withEnv(
      { AKAN_BUILDER_MAX_RSS_MB: undefined, AKAN_BUILDER_MAX_RSS: undefined, AKAN_MEMORY_LIMIT: undefined },
      () => {
        expect(IncrementalBuilderHost.maxRssBytes()).toBe(2_048 * 1024 * 1024);
      },
    );
  });

  test("derives the ceiling from the sandbox's own limit, wherever it runs", () => {
    withEnv(
      {
        AKAN_BUILDER_MAX_RSS_MB: undefined,
        AKAN_BUILDER_MAX_RSS: undefined,
        AKAN_MEMORY_LIMIT: String(4 * 1024 * 1024 * 1024),
      },
      () => {
        expect(IncrementalBuilderHost.maxRssBytes()).toBe(Math.floor(4 * 1024 * 1024 * 1024 * 0.35));
      },
    );
  });

  test("honors an explicit override and treats 0 as unbounded", () => {
    withEnv({ AKAN_BUILDER_MAX_RSS_MB: "700" }, () => {
      expect(IncrementalBuilderHost.maxRssBytes()).toBe(700 * 1024 * 1024);
    });
    withEnv({ AKAN_BUILDER_MAX_RSS_MB: "0" }, () => {
      expect(IncrementalBuilderHost.maxRssBytes()).toBeNull();
    });
  });

  test("takes a share of a declared memory limit, leaving room for the other dev processes", () => {
    withEnv({ AKAN_BUILDER_MAX_RSS_MB: undefined, AKAN_BUILDER_MAX_RSS: undefined, AKAN_MEMORY_LIMIT: "4gb" }, () => {
      expect(IncrementalBuilderHost.maxRssBytes()).toBe(Math.floor(4 * 1024 ** 3 * 0.35));
    });
  });
});
