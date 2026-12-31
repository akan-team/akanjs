import { afterEach, describe, expect, jest, mock, spyOn, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import type { BuilderMessage, ChangeBatch, DevBuildStatus } from "akanjs/server/buildContract";
import { IncrementalBuilderHost } from "../incrementalBuilder";
import { createTempApp, isolateEnv, tempRoots, writeText } from "../test/testHelpers";
import { backendRecoveryPolicy, type DevHostEvent } from "./devHostState";
import { InstallWait } from "./installWait";

interface FakeWatcher {
  onBatch: (batch: ChangeBatch) => void;
  stopped: number;
}

const watchers: FakeWatcher[] = [];

mock.module("../frontendBuild/watchRootResolver", () => ({
  WatchRootResolver: class {
    async resolve() {
      return ["/repo"];
    }
  },
}));
mock.module("../frontendBuild/hmrWatcher", () => ({
  HmrWatcher: class {
    readonly #watcher: FakeWatcher;
    constructor({ onBatch }: { onBatch: (batch: ChangeBatch) => void }) {
      this.#watcher = { onBatch, stopped: 0 };
      watchers.push(this.#watcher);
    }
    async start() {}
    stop() {
      this.#watcher.stopped += 1;
    }
    async close() {
      this.stop();
      return null;
    }
  },
}));

const { AkanAppHost } = await import("./akanApp.host");

type Boot = "ready" | "exit" | "hold" | "starting";

interface BuilderStartOptions {
  announceBootState?: boolean;
  onExit?: () => void;
  onReady?: () => void;
  onBaseBuilt?: (phaseMs: Record<string, number>) => void;
  onRestartReady?: () => void;
  onAway?: () => void;
}

interface FakeBuilder {
  status: string;
  announcesBoot: boolean;
  sent: BuilderMessage[];
  recycled: string[];
  stopped: number;
  toHost: (message: BuilderMessage) => void;
  baseBuilt: (phaseMs?: Record<string, number>) => void;
  exit: () => void;
  ready: () => void;
  away: () => void;
  restartReady: () => void;
}

interface FakeBackend {
  awaitsArtifact: boolean;
  fetchCap: string | undefined;
  awaitsReplay: boolean;
  migrations: string[];
  sent: BuilderMessage[];
  signals: string[];
  lingers: boolean;
  say: (message: BuilderMessage) => void;
  crash: () => void;
  exit: () => void;
}

interface BackendSpawnOptions {
  env?: Record<string, string>;
  ipc: (message: BuilderMessage) => void;
  onExit?: (proc: unknown, code: number | null, signal: string | null) => void;
}

const track = tempRoots();
const hosts: InstanceType<typeof AkanAppHost>[] = [];
const restores: (() => void)[] = [];

afterEach(async () => {
  try {
    await Promise.all(hosts.splice(0).map((host) => host.stop()));
  } finally {
    for (const restore of restores.splice(0)) restore();
    watchers.length = 0;
  }
});

const until = async (done: () => boolean, timeoutMs = 5_000) => {
  const deadline = performance.now() + timeoutMs;
  while (!done() && performance.now() < deadline) await Bun.sleep(10);
  return done();
};

const fakeBuilder = (toHost: (message: BuilderMessage) => void, boot: Boot) => {
  let options: BuilderStartOptions = {};
  const builder: FakeBuilder = {
    status: "stopped",
    announcesBoot: false,
    sent: [],
    recycled: [],
    stopped: 0,
    toHost,
    baseBuilt: (phaseMs = {}) => options.onBaseBuilt?.(phaseMs),
    exit: () => {
      builder.status = "stopped";
      options.onExit?.();
    },
    ready: () => {
      builder.status = "ready";
      options.onReady?.();
    },
    away: () => {
      builder.status = "restarting";
      options.onAway?.();
    },
    restartReady: () => {
      builder.status = "ready";
      options.onRestartReady?.();
    },
  };
  const host = {
    patcherOff: false,
    pid: process.pid,
    get status() {
      return builder.status;
    },
    start: (startOptions: BuilderStartOptions) => {
      options = startOptions;
      builder.announcesBoot = !!startOptions.announceBootState;
      if (boot === "exit") {
        builder.status = "stopped";
        options.onExit?.();
      } else if (boot === "ready") {
        builder.baseBuilt();
        builder.ready();
      } else {
        builder.status = "starting";
        if (boot === "starting") options.onReady?.();
      }
    },
    send: (message: BuilderMessage) => {
      if (builder.status !== "ready") return false;
      builder.sent.push(message);
      return true;
    },
    stop: () => {
      builder.stopped += 1;
      builder.status = "stopped";
    },
    recycle: (reason: string) => {
      if (builder.status !== "ready") return false;
      builder.recycled.push(reason);
      builder.status = "recycling";
      return true;
    },
  };
  return { builder, host: host as unknown as IncrementalBuilderHost };
};

const fakeBackends = () => {
  const backends: FakeBackend[] = [];
  const spawn = Bun.spawn;
  const spawned = spyOn(Bun, "spawn").mockImplementation(((cmd: string[], options: BackendSpawnOptions) => {
    if (cmd[0] !== "bun" || cmd[1] !== "apps/demo/main.ts") return spawn(cmd, options as Parameters<typeof spawn>[1]);
    const exit = Promise.withResolvers<number>();
    let exited = false;
    const finish = (code: number, signal: string | null) => {
      if (exited) return;
      exited = true;
      exit.resolve(code);
      queueMicrotask(() => options.onExit?.(proc, code, signal));
    };
    const backend: FakeBackend = {
      awaitsArtifact: options.env?.AKAN_DEV_AWAIT_ARTIFACT === "1",
      fetchCap: options.env?.BUN_CONFIG_MAX_HTTP_REQUESTS,
      awaitsReplay: options.env?.AKAN_DEV_AWAIT_REPLAY === "1",
      migrations: Object.keys(JSON.parse(options.env?.AKAN_DEV_MIGRATIONS ?? "{}") as Record<string, number>),
      sent: [],
      signals: [],
      lingers: false,
      say: (message) => options.ipc(message),
      crash: () => finish(1, null),
      exit: () => finish(0, "SIGTERM"),
    };
    const proc = {
      pid: 5_000_000 + backends.length,
      killed: false,
      exited: exit.promise,
      send: (message: BuilderMessage) => void backend.sent.push(message),
      kill: (signal = "SIGTERM") => {
        backend.signals.push(signal);
        proc.killed = true;
        if (!backend.lingers || signal === "SIGKILL") finish(0, signal);
      },
    };
    backends.push(backend);
    return proc;
  }) as unknown as typeof Bun.spawn);
  restores.push(() => spawned.mockRestore());
  return backends;
};

const devHost = async (boots: Boot[] = []) => {
  const { root, app } = track(await createTempApp("demo"));
  const mainPath = path.join(root, "apps/demo/main.ts");
  await writeText(mainPath, "export const version = 1;\n");
  const backends = fakeBackends();
  const builders: FakeBuilder[] = [];
  const events: DevHostEvent[] = [];
  const eventTimes: number[] = [];
  const logs: string[] = [];
  const create = IncrementalBuilderHost.create;
  IncrementalBuilderHost.create = (async (_app: unknown, _env: unknown, toHost: (message: BuilderMessage) => void) => {
    const { builder, host } = fakeBuilder(toHost, boots.shift() ?? "ready");
    builders.push(builder);
    return host;
  }) as unknown as typeof IncrementalBuilderHost.create;
  restores.push(() => {
    IncrementalBuilderHost.create = create;
  });
  const host = new AkanAppHost(app, {
    env: { ...process.env } as Record<string, string>,
    onDevEvent: (event) => {
      events.push(event);
      eventTimes.push(performance.now());
    },
  });
  hosts.push(host);
  const awaited: { text: string; resolve: () => void }[] = [];
  for (const level of ["verbose", "info", "warn", "error"] as const)
    spyOn(host.logger, level).mockImplementation((message: string) => {
      logs.push(message);
      for (const waiter of awaited.filter(({ text }) => message.includes(text))) {
        awaited.splice(awaited.indexOf(waiter), 1);
        waiter.resolve();
      }
    });
  return {
    app,
    host,
    root,
    mainPath,
    backends,
    builders,
    events,
    logs,
    builder: () => builders.at(-1) as FakeBuilder,
    backend: () => backends.at(-1) as FakeBackend,
    logged: (text: string) => logs.some((line) => line.includes(text)),
    nextLog: (text: string) => new Promise<void>((resolve) => void awaited.push({ text, resolve })),
    suspended: () => events.some((event) => "state" in event && event.state === "suspended"),
    suspendedAt: () => eventTimes[events.findIndex((event) => "state" in event && event.state === "suspended")],
    lastState: () => events.flatMap((event) => ("state" in event ? [event.state] : [])).at(-1),
  };
};

type DevHost = Awaited<ReturnType<typeof devHost>>;

const readyBackend = (dev: DevHost) => dev.backend().say({ type: "backend-ready", pid: 1 });

const backendStatusesOf = (dev: DevHost) =>
  dev
    .backend()
    .sent.flatMap((message) =>
      message.type === "build-status" && message.data.phase === "backend"
        ? [{ ok: message.data.ok, generation: message.data.generation }]
        : [],
    );

const startedHost = async (boots: Boot[] = []) => {
  const dev = await devHost(boots);
  await dev.host.start();
  readyBackend(dev);
  return dev;
};

const pages = (generation: number, reason?: "builder-recycle", bundle = generation) =>
  ({
    type: "pages-updated",
    data: { bundlePath: `/app/pages-${bundle}.js`, buildId: bundle, generation, ...(reason ? { reason } : {}) },
  }) as BuilderMessage;

const status = (generation: number, ok: boolean, files = ["/app/lib/a.ts"]): DevBuildStatus => ({
  generation,
  phase: "pages",
  ok,
  files,
  ...(ok ? {} : { message: "Type error" }),
});

const invalidate = (generation: number, actions: string[], files: string[] = ["/app/lib/a.ts"]) =>
  ({
    type: "invalidate",
    kinds: [],
    files,
    generation,
    devPlan: {
      generation,
      files,
      generatedFiles: [],
      roles: ["server"],
      actions,
      reasonByFile: {},
      metadataFiles: [],
      restartsBackend: actions.includes("restart-backend"),
    },
  }) as unknown as BuilderMessage;

const mainFileOf = (dev: { root: string }) => path.join(dev.root, "apps/demo/main.ts");

const metrics = (generation: number) =>
  ({ type: "builder-metrics", data: { rssBytes: 64 * 1024 * 1024, generation, workCount: 3 } }) as BuilderMessage;

const sentOf = (messages: BuilderMessage[], type: BuilderMessage["type"]) =>
  messages.filter((message) => message.type === type);

const statusesOf = (messages: BuilderMessage[]) =>
  messages.flatMap((message) => (message.type === "build-status" ? [message.data] : []));

describe("AkanAppHost relays the builder to the backend", () => {
  isolateEnv({ AKAN_PUBLIC_REPO_NAME: "repo", AKAN_PUBLIC_SERVE_DOMAIN: "localhost", AKAN_PUBLIC_ENV: "local" });

  test("hands the backend every builder event it does not act on itself", async () => {
    const dev = await startedHost();
    const events: BuilderMessage[] = [
      { type: "builder-ready" },
      { type: "csr-updated", data: { generation: 1, mode: "registry", reload: false } },
      { type: "ssr-updated", data: { generation: 1, reload: false } },
    ];
    for (const event of events) dev.builder().toHost(event);

    expect(await until(() => dev.backend().sent.length >= events.length)).toBe(true);
    expect(dev.backend().sent).toEqual(events);
  });

  test("replays the last good pages and css to a backend that is ready only after they were built", async () => {
    const dev = await devHost();
    await dev.host.start();
    const css = { type: "css-updated", data: { generation: 3, cssAssets: {} } } as unknown as BuilderMessage;
    dev.builder().toHost(pages(2));
    dev.builder().toHost(css);
    expect(await until(() => dev.host.env.AKAN_BUILDER_INITIAL_GENERATION === "3")).toBe(true);
    expect(dev.backend().sent).toEqual([]);

    readyBackend(dev);

    expect(dev.backend().sent).toEqual([css, pages(2)]);
  });

  test("passes on a recycled builder's pages only when its bundle moved", async () => {
    const dev = await startedHost();
    dev.builder().toHost(pages(2));
    dev.builder().toHost(pages(9, "builder-recycle", 2));
    expect(await until(() => dev.host.env.AKAN_BUILDER_INITIAL_GENERATION === "9")).toBe(true);
    expect(sentOf(dev.backend().sent, "pages-updated")).toEqual([pages(2)]);

    dev.builder().toHost(pages(10, "builder-recycle"));

    expect(await until(() => sentOf(dev.backend().sent, "pages-updated").length === 2)).toBe(true);
  });

  test("relays a build status to the backend, and starts the next builder from its generation", async () => {
    const dev = await startedHost();

    dev.builder().toHost({ type: "build-status", data: status(5, true) });

    expect(await until(() => statusesOf(dev.backend().sent).length > 0)).toBe(true);
    expect(statusesOf(dev.backend().sent)).toEqual([status(5, true)]);
    expect(dev.host.env.AKAN_BUILDER_INITIAL_GENERATION).toBe("5");
  });

  test("holds a dev-host restart whose generation failed to build, and tells the backend why", async () => {
    const dev = await startedHost();
    const onHold = () => statusesOf(dev.backend().sent).some((sent) => sent.phase === "scan" && !sent.ok);

    dev.builder().toHost({ type: "build-status", data: status(7, false) });
    dev.builder().toHost(invalidate(7, ["restart-dev-host"]));

    expect(await until(() => onHold() || dev.builders.length > 1)).toBe(true);
    expect(onHold()).toBe(true);
    expect(dev.builders).toHaveLength(1);
  });

  test("a config that does not load stops nothing and says why, and the save that fixes it restarts both", async () => {
    const dev = await startedHost();
    const configPath = path.join(dev.root, "apps/demo/akan.config.ts");
    await writeText(configPath, "export default { api: \n");

    dev.builder().toHost(invalidate(2, ["restart-dev-host"], [configPath]));

    const refused = () => statusesOf(dev.backend().sent).find((sent) => sent.phase === "scan" && !sent.ok);
    expect(await until(() => refused() !== undefined)).toBe(true);
    expect(refused()?.message).toContain("(apps/demo/akan.config.ts:");
    expect(refused()?.message).toContain("The dev server keeps running on the previous config");
    expect([dev.backends.length, dev.builders.length, dev.builder().stopped]).toEqual([1, 1, 0]);
    expect(dev.backend().signals).toEqual([]);

    await writeText(configPath, "export default {};\n");
    dev.builder().toHost(invalidate(3, ["restart-dev-host"], [configPath]));

    expect(await until(() => dev.backends.length === 2)).toBe(true);
    expect(dev.backends[0].signals).toEqual(["SIGTERM"]);
    expect(dev.builders).toHaveLength(2);
  });

  test("retries a config restart that failed to apply once a green build touches its file", async () => {
    const dev = await startedHost();
    const configPath = path.join(dev.root, "apps/demo/akan.config.ts");
    spyOn(dev.app, "getConfig").mockRejectedValueOnce(new Error("akan.config.ts does not load"));
    dev.builder().toHost(invalidate(2, ["restart-dev-host"], [configPath]));
    expect(await until(() => dev.logged("Config change failed to apply"))).toBe(true);
    expect(dev.backends).toHaveLength(1);

    dev.builder().toHost({ type: "build-status", data: status(3, true, [configPath]) });

    expect(await until(() => dev.backends.length === 2)).toBe(true);
  });

  test("restarts the backend for an invalidate whose plan restarts it", async () => {
    const dev = await startedHost();

    dev.builder().toHost(invalidate(4, ["restart-backend"], [mainFileOf(dev)]));

    expect(await until(() => dev.backends.length === 2)).toBe(true);
    expect(dev.backends[0].signals).toEqual(["SIGTERM"]);
  });

  test("has the first backend that starts name the migrations, and none after it", async () => {
    const dev = await devHost();
    const id = "202612250100_ticketHeading";
    await writeText(path.join(dev.app.cwdPath, "script", "migration", `${id}.ts`), "export default {};\n");
    const restarted = async (generation: number) => {
      dev.builder().toHost(invalidate(generation, ["restart-backend"], [mainFileOf(dev)]));
      expect(await until(() => dev.backends.length === generation + 1)).toBe(true);
    };
    await dev.host.start();
    await restarted(1);
    readyBackend(dev);
    await restarted(2);
    readyBackend(dev);
    await restarted(3);

    expect(dev.backends.map(({ migrations }) => migrations)).toEqual([[id], [id], [], []]);
  });

  test("tells a backend it starts to wait for a replay only once there is a pages build to replay", async () => {
    const dev = await startedHost();
    dev.builder().toHost(invalidate(1, ["restart-backend"], [mainFileOf(dev)]));
    expect(await until(() => dev.backends.length === 2)).toBe(true);
    readyBackend(dev);

    dev.builder().toHost(pages(2));
    dev.builder().toHost(invalidate(3, ["restart-backend"], [mainFileOf(dev)]));
    expect(await until(() => dev.backends.length === 3)).toBe(true);
    readyBackend(dev);

    expect(dev.backends.map((backend) => backend.awaitsReplay)).toEqual([false, false, true]);
    expect(sentOf(dev.backend().sent, "pages-updated")).toEqual([pages(2)]);
  });

  test.each([
    ["the save that fixes the pages", ["ready", "starting"] as Boot[], true],
    ["the return of a builder that had not come up", ["ready", "exit", "exit", "exit", "ready"] as Boot[], false],
  ])(
    "a backend a config save restarted while no pages built gets them with %s",
    async (_how, boots, isFixed) => {
      const dev = await startedHost(boots);
      const artifact = path.join(dev.root, "apps/demo/.akan/artifact/base-artifact.json");
      if (!isFixed) {
        const create = IncrementalBuilderHost.create;
        //? The builder that comes back built its pages before it says so; a save would report them, and here is none.
        IncrementalBuilderHost.create = (async (...args: Parameters<typeof create>) => {
          if (dev.builders.length === 4) await writeText(artifact, "{}\n");
          return await create(...args);
        }) as typeof create;
      }
      dev.builder().toHost(invalidate(2, ["restart-dev-host"], [path.join(dev.root, "apps/demo/akan.config.ts")]));
      expect(await until(() => dev.backends.length === 2)).toBe(true);
      readyBackend(dev);

      if (isFixed) {
        dev.builder().toHost({ type: "build-status", data: { ...status(3, true), phase: "css" } });
        expect(await until(() => statusesOf(dev.backend().sent).some(({ generation }) => generation === 3))).toBe(true);
        expect(dev.backends).toHaveLength(2);
        await writeText(artifact, "{}\n");
        for (const generation of [4, 5]) dev.builder().toHost({ type: "build-status", data: status(generation, true) });
      }

      expect(await until(() => dev.backends.length === 3)).toBe(true);
      readyBackend(dev);
      dev.builder().toHost({ type: "build-status", data: status(6, true) });
      expect(await until(() => statusesOf(dev.backend().sent).some(({ generation }) => generation === 6))).toBe(true);
      await Bun.sleep(200);
      expect(dev.backends.map((backend) => backend.signals.length)).toEqual([1, 1, 0]);
    },
    20_000,
  );

  test("brings a backend that gave up back on the next green build", async () => {
    const policy = { ...backendRecoveryPolicy };
    Object.assign(backendRecoveryPolicy, { min: 5, max: 5, maxAttempts: 1 });
    restores.push(() => Object.assign(backendRecoveryPolicy, policy));
    const dev = await startedHost();
    dev.backend().crash();
    expect(await until(() => dev.backends.length === 2)).toBe(true);
    dev.backend().crash();
    expect(await until(() => dev.lastState() === "failed")).toBe(true);

    dev.builder().toHost({ type: "build-status", data: status(3, true) });

    expect(await until(() => dev.backends.length === 3)).toBe(true);
  });

  test("tells the pages of a backend that came back that it did, after more failures than there were saves", async () => {
    const policy = { ...backendRecoveryPolicy };
    Object.assign(backendRecoveryPolicy, { min: 5, max: 5, maxAttempts: 3 });
    restores.push(() => Object.assign(backendRecoveryPolicy, policy));
    const dev = await startedHost();
    for (let spawned = 1; spawned <= 4; spawned++) {
      expect(await until(() => dev.backends.length === spawned)).toBe(true);
      dev.backend().crash();
    }
    expect(await until(() => dev.lastState() === "failed")).toBe(true);

    dev.builder().toHost({ type: "build-status", data: status(1, true) });
    expect(await until(() => dev.backends.length === 5)).toBe(true);
    readyBackend(dev);

    expect(backendStatusesOf(dev)).toContainEqual({ ok: false, generation: 4 });
    expect(backendStatusesOf(dev).at(-1)).toEqual({ ok: true, generation: 4 });
  });

  test("keeps the failure of a batch replica that gave up while the replicas beside it get ready", async () => {
    const dev = await startedHost();
    const failure = { generation: -1, phase: "backend" as const, ok: false, files: [], message: "batch gave up" };
    const gaveUp = { ...failure, scope: "batch" };
    dev.backend().say({ type: "build-status", data: gaveUp });
    readyBackend(dev);
    expect(backendStatusesOf(dev).at(-1)).toEqual({ ok: false, generation: 1 });

    dev.builder().toHost(invalidate(1, ["restart-backend"], [mainFileOf(dev)]));
    expect(await until(() => dev.backends.length === 2)).toBe(true);
    readyBackend(dev);
    expect(backendStatusesOf(dev).at(-1)).toEqual({ ok: true, generation: 1 });
  });

  test("ends the failure of a traffic replica that was given up while it started slowly, once it is ready", async () => {
    const dev = await devHost();
    await dev.host.start();
    const message =
      "Backend replica 0/all failed 3 consecutive boots; waiting for a code change to retry: health-timeout";
    dev.backend().say({
      type: "build-status",
      data: { generation: -1, phase: "backend", ok: false, files: [], message },
    });
    readyBackend(dev);

    expect(backendStatusesOf(dev).at(-1)).toEqual({ ok: true, generation: 1 });
  });

  test("applies the first config save of a session whose batch replica gave up before the others were ready", async () => {
    const dev = await devHost();
    await dev.host.start();
    const gaveUp = { generation: -1, phase: "backend" as const, ok: false, files: [], message: "batch gave up" };
    dev.backend().say({ type: "build-status", data: gaveUp });
    readyBackend(dev);

    const configPath = path.join(dev.root, "apps/demo/akan.config.ts");
    dev.builder().toHost(invalidate(1, ["restart-dev-host"], [configPath]));
    expect(await until(() => dev.backends.length === 2, 1_500)).toBe(true);
  });

  test("applies the config save that mends a backend which does not boot", async () => {
    const dev = await devHost();
    await dev.host.start();
    const gaveUp = { generation: -1, phase: "backend" as const, ok: false, files: [], message: "replica gave up" };
    dev.backend().say({ type: "build-status", data: gaveUp });

    const configPath = path.join(dev.root, "apps/demo/akan.config.ts");
    dev.builder().toHost(invalidate(1, ["restart-dev-host"], [configPath]));
    expect(await until(() => dev.backends.length === 2, 1_500)).toBe(true);
  });

  test("reports the app booted once its backend is ready and the builder's boot builds settled", async () => {
    const dev = await startedHost();

    dev.builder().toHost({ type: "boot-armed" });

    expect(await until(() => dev.events.some((event) => "booted" in event), 2_000)).toBe(true);
    expect(dev.events.filter((event) => "booted" in event)).toEqual([{ app: "demo", booted: true }]);
  });
});

describe("AkanAppHost through a signal or dictionary save", () => {
  isolateEnv({ AKAN_PUBLIC_REPO_NAME: "repo", AKAN_PUBLIC_SERVE_DOMAIN: "localhost", AKAN_PUBLIC_ENV: "local" });

  const signalFile = "/app/lib/a/a.signal.ts";
  const metadataSave = (generation: number) =>
    ({
      type: "invalidate",
      kinds: ["code"],
      files: [signalFile],
      generation,
      devPlan: {
        generation,
        files: [signalFile],
        generatedFiles: [],
        roles: ["shared"],
        actions: ["rebuild-client", "restart-backend"],
        reasonByFile: { [signalFile]: ["shared-path"] },
        metadataFiles: [signalFile],
        restartsBackend: true,
      },
    }) as unknown as BuilderMessage;
  const registry = { type: "ssr-updated", data: { generation: 3, reload: true, epoch: 30 } } as BuilderMessage;
  const css = (generation: number) =>
    ({ type: "css-updated", data: { generation, cssAssets: {} } }) as unknown as BuilderMessage;
  const phaseStatus = (generation: number, phase: DevBuildStatus["phase"], ok: boolean) =>
    ({ type: "build-status", data: { ...status(generation, ok), phase } }) as BuilderMessage;
  //? Css passes through the hold, and the host handles builder messages in order: once it lands, so did the ones before.
  const handled = async (dev: DevHost, generation: number) => {
    const marker = css(generation);
    dev.builder().toHost(marker);
    return await until(() => dev.backends[0].sent.includes(marker));
  };

  test("restarts the backend and not the builder once the save's pages build is green, and the running backend never takes that batch's updates", async () => {
    const dev = await startedHost();

    dev.builder().toHost(metadataSave(8));
    dev.builder().toHost(registry);
    dev.builder().toHost(pages(8));
    expect(await handled(dev, 8)).toBe(true);
    await Bun.sleep(300);
    expect(dev.backends).toHaveLength(1);
    expect(sentOf(dev.backends[0].sent, "invalidate")).toEqual([metadataSave(8)]);
    expect(sentOf(dev.backends[0].sent, "ssr-updated")).toEqual([]);
    expect(sentOf(dev.backends[0].sent, "pages-updated")).toEqual([]);

    dev.builder().toHost({ type: "build-status", data: status(8, true) });

    expect(await until(() => dev.backends.length === 2)).toBe(true);
    readyBackend(dev);
    expect(sentOf(dev.backend().sent, "pages-updated")).toEqual([pages(8)]);
    expect(dev.builders).toHaveLength(1);
    expect(dev.builder().stopped).toBe(0);
    expect(dev.logged("recycling builder/backend")).toBe(false);
  });

  test("a red pages build hands the held updates to the running backend before its status, and the next green one restarts it", async () => {
    const dev = await startedHost();
    dev.builder().toHost(metadataSave(8));
    dev.builder().toHost(registry);

    dev.builder().toHost({ type: "build-status", data: status(8, false) });

    expect(await until(() => statusesOf(dev.backends[0].sent).some((sent) => sent.generation === 8))).toBe(true);
    const sent = dev.backends[0].sent;
    expect(sent.indexOf(registry)).toBeGreaterThan(-1);
    expect(sent.indexOf(registry)).toBeLessThan(
      sent.findIndex((message) => message.type === "build-status" && message.data.generation === 8),
    );
    expect(dev.backends).toHaveLength(1);

    dev.builder().toHost(invalidate(9, ["rebuild-client"]));
    dev.builder().toHost(pages(9));
    dev.builder().toHost({ type: "build-status", data: status(9, true) });

    expect(await until(() => dev.backends.length === 2)).toBe(true);
    expect(sentOf(dev.backends[0].sent, "pages-updated")).toEqual([]);
    expect(dev.builders).toHaveLength(1);
  });

  test("a server save while the restart waits joins it instead of restarting the backend before the pages build", async () => {
    const dev = await startedHost();
    dev.builder().toHost(metadataSave(8));
    dev.builder().toHost(invalidate(9, ["restart-backend"], ["/app/lib/a/a.service.ts"]));
    expect(await handled(dev, 9)).toBe(true);
    await Bun.sleep(300);
    expect(dev.backends).toHaveLength(1);

    dev.builder().toHost({ type: "build-status", data: status(9, true) });

    expect(await until(() => dev.backends.length === 2)).toBe(true);
    await Bun.sleep(300);
    expect(dev.backends).toHaveLength(2);
  });

  test("a pages build older than the save, or green while a registry build since the save failed, keeps the backend", async () => {
    const dev = await startedHost();
    dev.builder().toHost(metadataSave(8));
    dev.builder().toHost({ type: "build-status", data: status(7, true) });
    dev.builder().toHost(phaseStatus(8, "ssr", false));
    dev.builder().toHost({ type: "build-status", data: status(8, true) });
    expect(await handled(dev, 8)).toBe(true);
    await Bun.sleep(300);
    expect(dev.backends).toHaveLength(1);

    dev.builder().toHost(invalidate(9, ["rebuild-client"]));
    dev.builder().toHost(phaseStatus(9, "ssr", true));
    dev.builder().toHost({ type: "build-status", data: status(9, true) });

    expect(await until(() => dev.backends.length === 2)).toBe(true);
  });
});

describe("AkanAppHost through a builder's own restart", () => {
  isolateEnv({ AKAN_PUBLIC_REPO_NAME: "repo", AKAN_PUBLIC_SERVE_DOMAIN: "localhost", AKAN_PUBLIC_ENV: "local" });

  test("hands the returning builder the requests held for it, and the backend its last good state again", async () => {
    const dev = await startedHost();
    dev.builder().toHost(pages(2));
    expect(await until(() => sentOf(dev.backend().sent, "pages-updated").length === 1)).toBe(true);

    dev.builder().away();
    dev.backend().say({ type: "build-graph", id: 4 });
    expect(dev.builder().sent).toEqual([]);
    dev.builder().restartReady();

    expect(sentOf(dev.builder().sent, "build-graph")).toHaveLength(1);
    expect(sentOf(dev.backend().sent, "pages-updated")).toEqual([pages(2), pages(2)]);
  });

  test("restarts the backend for a backend file saved while the builder was away", async () => {
    const dev = await startedHost();

    dev.builder().away();
    expect(await until(() => dev.logged("[builder-gap] stamped"))).toBe(true);
    await writeText(dev.mainPath, "export const version = 22;\n");
    dev.builder().restartReady();

    expect(await until(() => dev.backends.length === 2)).toBe(true);
    expect(
      dev.logged("1 backend file(s) changed while the builder was away; restarting the backend to load them"),
    ).toBe(true);
  });

  test("restarts the backend for a backend file whose batch died with the builder", async () => {
    const dev = await startedHost();

    await writeText(dev.mainPath, "export const version = 22;\n");
    dev.builder().away();
    dev.builder().restartReady();

    expect(await until(() => dev.backends.length === 2)).toBe(true);
  });

  test("drops the requests a restarted backend's predecessor left held for the builder", async () => {
    const dev = await startedHost();
    dev.builder().away();
    dev.backend().say({ type: "build-graph", id: 1 });

    dev.builder().toHost(invalidate(4, ["restart-backend"], [mainFileOf(dev)]));
    expect(await until(() => dev.backends.length === 2)).toBe(true);
    dev.builder().restartReady();

    expect(dev.builder().sent).toEqual([]);
  });

  test("recycles a builder past its rss ceiling, and counts a save made from that request as missed", async () => {
    process.env.AKAN_BUILDER_MAX_RSS_MB = "1";
    const dev = await startedHost();

    dev.builder().toHost(metrics(1));
    expect(await until(() => dev.builder().recycled.length > 0)).toBe(true);
    expect(await until(() => dev.logged("[builder-gap] stamped"))).toBe(true);
    await writeText(dev.mainPath, "export const version = 22;\n");
    dev.builder().away();
    dev.builder().restartReady();

    expect(await until(() => dev.backends.length === 2)).toBe(true);
    expect(await until(() => dev.logged("a freshly recycled builder is already at"))).toBe(true);
  });

  test("skips an rss recycle while a dev-host restart is on hold", async () => {
    process.env.AKAN_BUILDER_MAX_RSS_MB = "1";
    const dev = await startedHost();
    dev.builder().toHost({ type: "build-status", data: status(7, false) });
    dev.builder().toHost(invalidate(7, ["restart-dev-host"]));

    dev.builder().toHost(metrics(8));

    const skipped = () => dev.logged("a dev restart is already pending");
    expect(await until(() => skipped() || dev.builder().recycled.length > 0)).toBe(true);
    expect(skipped()).toBe(true);
    expect(dev.builder().recycled).toEqual([]);
  });

  test("forgets an armed rss recycle once the builder is replaced", async () => {
    process.env.AKAN_BUILDER_MAX_RSS_MB = "1";
    process.env.AKAN_DEV_IDLE_SUSPEND_MS = "50";
    const dev = await devHost();
    await dev.host.start();
    dev.builder().toHost(metrics(1));
    dev.builder().toHost(invalidate(2, ["restart-dev-host"]));
    expect(await until(() => dev.backends.length === 2)).toBe(true);

    readyBackend(dev);

    const restartPending = () => dev.logged("skipped (restart-pending)");
    expect(await until(() => dev.suspended() || restartPending())).toBe(true);
    expect(restartPending()).toBe(false);
  });
});

describe("AkanAppHost through an idle suspend", () => {
  isolateEnv({
    AKAN_PUBLIC_REPO_NAME: "repo",
    AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
    AKAN_PUBLIC_ENV: "local",
    AKAN_DEV_IDLE_SUSPEND_MS: "50",
  });

  const suspendedHost = async (boots: Boot[] = []) => {
    const dev = await startedHost(boots);
    expect(await until(dev.suspended)).toBe(true);
    return dev;
  };

  test("releases the builder, and comes back as ready on a new one", async () => {
    const dev = await suspendedHost();
    expect(dev.builders[0].stopped).toBe(1);

    watchers[0].onBatch({ files: ["/app/ui/Button.css"], kinds: new Set(["css"]) });

    expect(await until(() => dev.lastState() === "ready")).toBe(true);
    expect(dev.builders).toHaveLength(2);
  });

  test("restarts the backend for a backend file saved while the builder was released", async () => {
    const dev = await suspendedHost();
    expect(await until(() => dev.logged("[builder-gap] stamped"))).toBe(true);
    await writeText(dev.mainPath, "export const version = 22;\n");

    dev.backend().say({ type: "build-graph", id: 3 });

    expect(await until(() => dev.backends.length === 2)).toBe(true);
  });

  test("answers a held request when the builder cannot start, and reports the builder recovered once it can", async () => {
    const dev = await suspendedHost(["ready", "exit", "exit", "exit", "hold"]);
    const backend = dev.backend();

    backend.say({ type: "build-graph", id: 6 });
    expect(await until(() => sentOf(backend.sent, "build-graph-res").length > 0)).toBe(true);
    expect(sentOf(backend.sent, "build-graph-res")).toEqual([
      { type: "build-graph-res", id: 6, ok: false, error: "builder failed to start", kind: "unavailable" },
    ]);

    expect(await until(() => dev.builders.length === 5)).toBe(true);
    expect(dev.builders.map((builder) => builder.announcesBoot)).toEqual([false, true, true, true, true]);
    backend.say({ type: "build-graph", id: 8 });
    expect(dev.builder().sent).toEqual([]);
    dev.builder().ready();
    expect(dev.builder().sent).toHaveLength(1);

    expect(await until(() => statusesOf(backend.sent).some((sent) => sent.message === "Builder recovered"))).toBe(true);
  }, 10_000);

  test("stops watching for edits once the host stops", async () => {
    const dev = await suspendedHost();
    expect(watchers.map((watcher) => watcher.stopped)).toEqual([0]);

    await dev.host.stop();

    expect(watchers.map((watcher) => watcher.stopped)).toEqual([1]);
  });

  test.each([
    ["the builder is not ready", "builder-not-ready", ["starting"], readyBackend],
    ["the backend is not ready", "backend-not-ready", [], () => undefined],
    [
      "the build is failing",
      "build-failed",
      [],
      (dev: DevHost) => {
        dev.builder().toHost({ type: "build-status", data: status(2, false) });
        readyBackend(dev);
      },
    ],
    [
      "a backend restart is pending",
      "restart-pending",
      [],
      (dev: DevHost) => {
        readyBackend(dev);
        dev.builder().toHost(invalidate(3, ["restart-backend"], [mainFileOf(dev)]));
      },
    ],
    [
      "an rss recycle is armed",
      "restart-pending",
      [],
      (dev: DevHost) => {
        process.env.AKAN_BUILDER_MAX_RSS_MB = "1";
        dev.builder().toHost(metrics(1));
        readyBackend(dev);
      },
    ],
  ] as [string, string, Boot[], (dev: DevHost) => void][])(
    "keeps the builder while %s",
    async (_when, decision, boots, arrange) => {
      const dev = await devHost(boots);
      await dev.host.start();
      arrange(dev);

      const skipped = () => dev.logged(`[idle-suspend] skipped (${decision})`);
      expect(await until(() => skipped() || dev.suspended())).toBe(true);
      expect(skipped()).toBe(true);
      expect(dev.suspended()).toBe(false);
    },
  );

  test("keeps the builder while a config change that failed to apply waits for its fix", async () => {
    const dev = await devHost();
    await dev.host.start();
    const configPath = path.join(dev.root, "apps/demo/akan.config.ts");
    spyOn(dev.app, "getConfig").mockRejectedValue(new Error("akan.config.ts does not load"));
    dev.builder().toHost(invalidate(2, ["restart-dev-host"], [configPath]));
    expect(await until(() => dev.logged("Config change failed to apply"))).toBe(true);
    readyBackend(dev);
    const greenAt = dev.logs.length;

    dev.builder().toHost({ type: "build-status", data: { generation: 3, phase: "scan", ok: true, files: [] } });

    const skipped = () => dev.logs.slice(greenAt).some((line) => line.includes("skipped (restart-pending)"));
    expect(await until(() => skipped() || dev.suspended())).toBe(true);
    expect(dev.suspended()).toBe(false);
  }, 10_000);

  //? Activity only re-arms the idle timer, so the time the suspend lands is the one thing that shows it.
  test.each([
    ["a builder message", (dev: DevHost) => dev.builder().toHost({ type: "builder-ready" })],
    ["a backend request", (dev: DevHost) => dev.backend().say({ type: "build-graph", id: 1 })],
  ] as [string, (dev: DevHost) => void][])("%s puts the suspend off", async (_activity, poke) => {
    process.env.AKAN_DEV_IDLE_SUSPEND_MS = "400";
    const dev = await startedHost();
    let pokes = 0;
    let lastPokeAt = 0;
    const poking = setInterval(() => {
      if (pokes === 30) return clearInterval(poking);
      pokes += 1;
      lastPokeAt = performance.now();
      poke(dev);
    }, 20);
    restores.push(() => clearInterval(poking));

    expect(await until(() => pokes === 30 && dev.suspended())).toBe(true);
    expect(dev.suspendedAt() - lastPokeAt).toBeGreaterThanOrEqual(400);
  });
});

describe("AkanAppHost start and stop", () => {
  isolateEnv({ AKAN_PUBLIC_REPO_NAME: "repo", AKAN_PUBLIC_SERVE_DOMAIN: "localhost", AKAN_PUBLIC_ENV: "local" });

  test("a stop answers the requests held for the builder, then stops the backend and the builder", async () => {
    const dev = await startedHost();
    dev.builder().away();
    dev.backend().say({ type: "build-graph", id: 2 });

    await dev.host.stop();

    expect(dev.backend().sent).toEqual([
      { type: "build-graph-res", id: 2, ok: false, error: "dev server is shutting down", kind: "unavailable" },
    ]);
    expect(dev.backend().signals).toEqual(["SIGTERM"]);
    expect(dev.builder().stopped).toBe(1);
  });

  test("a stop while a dev-host restart waits on its new builder leaves no backend behind", async () => {
    const dev = await startedHost(["ready", "hold"]);
    dev.builder().toHost(invalidate(2, ["restart-dev-host"]));
    expect(await until(() => dev.builders.length === 2)).toBe(true);

    await dev.host.stop();

    expect(await until(() => dev.logged("restart failed generation=2"))).toBe(true);
    expect(dev.backends).toHaveLength(1);
  });

  test("a stop during a backend restart waits for it, and signals the backend once", async () => {
    const dev = await startedHost();
    dev.backend().lingers = true;
    dev.builder().toHost(invalidate(4, ["restart-backend"], [mainFileOf(dev)]));
    expect(await until(() => dev.backend().signals.length > 0)).toBe(true);

    const stopping = dev.host.stop();
    dev.backend().exit();
    await stopping;

    expect(dev.backends.map((backend) => backend.signals)).toEqual([["SIGTERM"]]);
  });

  test("drops a builder message that lands after the stop", async () => {
    const dev = await startedHost();
    await dev.host.stop();
    const seen = dev.events.length;

    dev.builder().toHost(invalidate(5, ["restart-backend"], [mainFileOf(dev)]));
    //? The dropped message and a handled one both settle in microtasks, so one macrotask turn shows either.
    await new Promise((resolve) => setImmediate(resolve));

    expect(dev.events.slice(seen)).toEqual([]);
  });

  test("says where a start's time went in one line, once the builder and the backend are both ready", async () => {
    const dev = await devHost(["hold"]);
    const starting = dev.host.start();
    expect(await until(() => dev.builders.length === 1)).toBe(true);
    dev.builder().baseBuilt({ runtime: 1, routes: 2, styles: 3, dictionary: 4, pages: 5, total: 15 });
    dev.builder().ready();
    await starting;
    const timelines = () => dev.logs.filter((line) => line.startsWith("ready in "));
    expect(timelines()).toEqual([]);

    readyBackend(dev);

    expect(timelines()).toHaveLength(1);
    expect(timelines()[0]).toContain("base build 15 [runtime 1 · routes 2 · styles 3 · dictionary 4 · pages 5]");
    expect(timelines()[0]).toMatch(/prepare \d+ · builder \d+: spawn \d+ .* · backend \d+ · first artifact at \d+\)$/);

    dev.backend().say({ type: "backend-ready", pid: 1 });
    expect(timelines()).toHaveLength(1);
  });

  test("a second start replaces the backend and the builder the first one started", async () => {
    const dev = await startedHost();

    await dev.host.start();

    expect(dev.backends.map((backend) => backend.signals)).toEqual([["SIGTERM"], []]);
    expect(dev.builders.map((builder) => builder.stopped)).toEqual([1, 0]);
  });
});

describe("AkanAppHost on a port that is held", () => {
  isolateEnv({
    AKAN_PUBLIC_REPO_NAME: "repo",
    AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
    AKAN_PUBLIC_ENV: "local",
    AKAN_COMMAND_TYPE: "start",
  });

  const holder = () =>
    Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => Response.json({ status: "running", pid: 4242, appName: "blog" }),
    });

  test("ends the start before anything is built", async () => {
    using held = holder();
    process.env.PORT = String(held.port);
    const dev = await devHost();

    await expect(dev.host.start()).rejects.toThrow(`Port ${held.port} is held by the dev server of blog (pid 4242)`);

    expect(dev.builders).toEqual([]);
    expect(dev.backends).toEqual([]);
  });

  test("ends the start, and its builder, when another start took the port while this one built", async () => {
    const free = holder();
    const { port } = free;
    free.stop(true);
    process.env.PORT = String(port);
    const dev = await devHost(["hold"]);
    await writeText(path.join(dev.root, "apps/demo/.akan/artifact/base-artifact.json"), "{}\n");
    const starting = dev.host.start();
    expect(await until(() => dev.builders.length === 1)).toBe(true);
    using _held = Bun.serve({ port, hostname: "127.0.0.1", fetch: () => Response.json({ status: "running", pid: 7 }) });
    dev.builder().ready();

    await expect(starting).rejects.toThrow(`Port ${port} is held by an akan dev server (pid 7)`);

    expect(dev.backends).toEqual([]);
    expect(dev.builder().stopped).toBe(1);
  });
});

describe("AkanAppHost boots the backend beside the first base build", () => {
  isolateEnv({ AKAN_PUBLIC_REPO_NAME: "repo", AKAN_PUBLIC_SERVE_DOMAIN: "localhost", AKAN_PUBLIC_ENV: "local" });

  const building = async (boots: Boot[] = ["hold"]) => {
    const dev = await devHost(boots);
    const outcome = { error: null as unknown, settled: false };
    const starting = dev.host.start().then(
      () => void Object.assign(outcome, { settled: true }),
      (error: unknown) => void Object.assign(outcome, { error, settled: true }),
    );
    return { dev, starting, outcome };
  };
  const artifactOf = (dev: DevHost) => path.join(dev.root, "apps/demo/.akan/artifact/base-artifact.json");
  const quiet = () => Bun.sleep(60);

  test("starts the backend while the builder still builds, told to hold its web surface for the artifact", async () => {
    const { dev, starting, outcome } = await building();
    expect(await until(() => dev.backends.length === 1)).toBe(true);
    expect(dev.backend().fetchCap).toBe(process.env.BUN_CONFIG_MAX_HTTP_REQUESTS ?? "65535");
    expect(dev.backend().awaitsArtifact).toBe(true);
    expect(outcome.settled).toBe(false);

    dev.builder().baseBuilt();
    dev.builder().ready();
    await starting;
    readyBackend(dev);

    expect(dev.backends.map((backend) => backend.signals)).toEqual([[]]);
    expect(dev.lastState()).toBe("ready");
  });

  test("a backend ready before the builder has its requests held, and gets its answers once the builder is ready", async () => {
    const { dev, starting } = await building();
    expect(await until(() => dev.backends.length === 1)).toBe(true);
    dev.builder().baseBuilt();
    readyBackend(dev);
    expect(dev.lastState()).toBe("ready");
    dev.backend().say({ type: "build-graph", id: 7 });
    await quiet();
    expect(dev.builder().sent).toEqual([]);
    expect(dev.backend().sent).toEqual([]);

    dev.builder().ready();
    await starting;

    expect(sentOf(dev.builder().sent, "build-graph")).toHaveLength(1);
    expect(dev.backends).toHaveLength(1);
  });

  test("a builder ready before the backend keeps what it built meanwhile, and the backend gets it at its ready", async () => {
    const { dev, starting } = await building();
    expect(await until(() => dev.backends.length === 1)).toBe(true);
    dev.builder().baseBuilt();
    dev.builder().ready();
    await starting;
    dev.builder().toHost(pages(3));
    dev.builder().toHost({ type: "build-status", data: status(3, false) });
    await quiet();
    expect(dev.backend().sent).toEqual([]);

    readyBackend(dev);

    expect(sentOf(dev.backend().sent, "pages-updated")).toEqual([pages(3)]);
    expect(statusesOf(dev.backend().sent)).toContainEqual(status(3, false));
  });

  test("a save that restarts the backend during start-up replaces it with one that no longer waits", async () => {
    const { dev, starting } = await building();
    expect(await until(() => dev.backends.length === 1)).toBe(true);
    dev.builder().baseBuilt();
    dev.builder().ready();
    await starting;

    dev.builder().toHost(invalidate(2, ["restart-backend"], [mainFileOf(dev)]));

    expect(await until(() => dev.backends.length === 2)).toBe(true);
    expect(dev.backends.map((backend) => backend.signals)).toEqual([["SIGTERM"], []]);
    expect(dev.backend().awaitsArtifact).toBe(false);
  });

  test("a boot build that wrote no artifact gets a backend that serves the API without waiting for one", async () => {
    const { dev, starting } = await building();
    expect(await until(() => dev.backends.length === 1)).toBe(true);

    dev.builder().ready();
    await starting;

    expect(dev.backends.map((backend) => backend.signals)).toEqual([["SIGTERM"], []]);
    expect(dev.backends.map((backend) => backend.awaitsArtifact)).toEqual([true, false]);
  });

  test("the save that fixes a failed boot build restarts the backend that came up without pages, once", async () => {
    const { dev, starting } = await building();
    expect(await until(() => dev.backends.length === 1)).toBe(true);
    dev.builder().ready();
    await starting;
    readyBackend(dev);

    dev.builder().baseBuilt();

    expect(await until(() => dev.backends.length === 3)).toBe(true);
    expect(dev.backends.map((backend) => backend.awaitsArtifact)).toEqual([true, false, false]);
    readyBackend(dev);
    dev.builder().baseBuilt();
    await quiet();
    expect(dev.backends).toHaveLength(3);
  });

  const installPolledFast = () => {
    const { pollMs } = InstallWait;
    restores.push(() => {
      InstallWait.pollMs = pollMs;
    });
    InstallWait.pollMs = 10;
  };
  const installSlugify = async (dev: DevHost) =>
    await writeText(path.join(dev.root, "node_modules/slugify/package.json"), "{}\n");
  const slugifyLacked = {
    type: "build-status",
    data: { ...status(1, false), message: "Cannot find package 'slugify' imported from /app/lib/a.ts" },
  } as const;
  const pagesLack = (specifier: string) =>
    ({
      type: "build-status",
      data: {
        ...status(3, false),
        message: `Bundle failed\n  Could not resolve: "${specifier}". Maybe you need to "bun install"?`,
      },
    }) as const;

  test("a boot build that lacked a package is built again, beside a new backend, once the package is installed", async () => {
    installPolledFast();
    const { dev, starting } = await building();
    expect(await until(() => dev.backends.length === 1)).toBe(true);
    dev.builder().toHost(pagesLack("slugify"));
    dev.builder().ready();
    await starting;
    readyBackend(dev);
    expect([dev.logged("Not installed: slugify. Run `bun install`"), dev.builders.length]).toEqual([true, 1]);

    await installSlugify(dev);

    expect(await until(() => dev.builders.length === 2 && dev.backends.length > 2)).toBe(true);
    expect(dev.builders[0]?.stopped).toBe(1);
  });

  test("a backend that lacked a package boots again beside the pages already built, once the package is installed", async () => {
    installPolledFast();
    const { dev, starting } = await building();
    expect(await until(() => dev.backends.length === 1)).toBe(true);
    dev.builder().baseBuilt();
    dev.builder().ready();
    await starting;
    dev.backend().say(slugifyLacked);
    expect(dev.logged("Not installed: slugify. Run `bun install`")).toBe(true);

    await installSlugify(dev);

    expect(await until(() => dev.backends.length === 2)).toBe(true);
    expect([dev.builders.length, dev.builder().stopped]).toEqual([1, 0]);
  });

  test("a mistyped path into a package added under a running server leaves the server and its last good pages", async () => {
    installPolledFast();
    const dev = await startedHost();
    dev.builder().toHost(pages(1));
    dev.builder().toHost({ type: "build-status", data: status(1, true) });
    await installSlugify(dev);

    dev.builder().toHost(pagesLack("slugify/indx"));
    expect(await until(() => dev.logged("slugify/indx"))).toBe(true);
    await quiet();

    expect([dev.builders.length, dev.backends.length, dev.logged("can be found now")]).toEqual([1, 1, false]);
  });

  test("a first build that mistypes a path into a package installed before the start restarts nothing", async () => {
    installPolledFast();
    const dev = await devHost(["hold"]);
    await installSlugify(dev);
    const { ctimeMs } = fs.statSync(path.join(dev.root, "node_modules/slugify"));
    expect(await until(() => Date.now() > ctimeMs)).toBe(true);
    const starting = dev.host.start();
    expect(await until(() => dev.backends.length === 1)).toBe(true);

    dev.builder().toHost(pagesLack("slugify/indx"));
    dev.builder().ready();
    await starting;
    await quiet();

    expect([dev.builders.length, dev.logged("slugify/indx"), dev.logged("can be found now")]).toEqual([1, true, false]);
  });

  test("the first build after a config change waits for a package as the one at the start does", async () => {
    installPolledFast();
    const dev = await startedHost(["ready", "hold"]);
    dev.builder().toHost({ type: "build-status", data: status(1, true) });
    dev.builder().toHost(invalidate(2, ["restart-dev-host"], [path.join(dev.root, "apps/demo/akan.config.ts")]));
    expect(await until(() => dev.builders.length === 2)).toBe(true);

    dev.builder().toHost(pagesLack("slugify"));
    dev.builder().ready();
    expect(await until(() => dev.logged("Not installed: slugify."))).toBe(true);
    await installSlugify(dev);

    expect(await until(() => dev.builders.length === 3)).toBe(true);
  });

  test("a host that is stopped while it waits for a package restarts nothing", async () => {
    installPolledFast();
    const { dev, starting } = await building();
    expect(await until(() => dev.backends.length === 1)).toBe(true);
    dev.builder().toHost(pagesLack("slugify"));
    dev.builder().ready();
    await starting;
    await dev.host.stop();

    await installSlugify(dev);
    await quiet();

    expect([dev.builders.length, dev.logged("Not installed"), dev.logged("can be found now")]).toEqual([
      1,
      true,
      false,
    ]);
  });

  test("a config that mistypes a path into a package added under a running server is tried once", async () => {
    installPolledFast();
    const dev = await startedHost();
    await installSlugify(dev);
    const config = path.join(dev.root, "apps/demo/akan.config.ts");
    await writeText(config, 'import wrong from "slugify/indx";\nexport default { wrong };\n');

    dev.builder().toHost(invalidate(1, ["restart-dev-host"], [config]));
    expect(await until(() => dev.logged("config restart failed"))).toBe(true);
    await quiet();

    expect(dev.logs.filter((line) => line.includes("config restart failed"))).toHaveLength(1);
  });

  test("a builder that never comes up takes the waiting backend down with the failed start", async () => {
    const { dev, starting, outcome } = await building(["hold", "exit", "exit"]);
    expect(await until(() => dev.backends.length === 1)).toBe(true);

    dev.builder().exit();
    await starting;

    expect(outcome.error).toBeInstanceOf(Error);
    expect(dev.backends.map((backend) => backend.signals)).toEqual([["SIGTERM"]]);
    await quiet();
    expect(dev.backends).toHaveLength(1);
  });

  test("a backend that dies while the builder builds comes back still waiting for the artifact", async () => {
    const { dev, starting } = await building();
    expect(await until(() => dev.backends.length === 1)).toBe(true);

    dev.backend().crash();

    expect(await until(() => dev.backends.length === 2, (backendRecoveryPolicy.min ?? 0) + 2_000)).toBe(true);
    expect(dev.backend().awaitsArtifact).toBe(true);
    dev.builder().baseBuilt();
    dev.builder().ready();
    await starting;
    expect(dev.backends).toHaveLength(2);
    expect(dev.backend().signals).toEqual([]);
  });

  test("a builder retried inside one start restarts a backend that booted on the artifact the first try wrote", async () => {
    const { dev, starting } = await building();
    expect(await until(() => dev.backends.length === 1)).toBe(true);
    dev.builder().baseBuilt();

    dev.builder().baseBuilt();

    expect(await until(() => dev.backends.length === 2)).toBe(true);
    expect(dev.backends.map((backend) => backend.awaitsArtifact)).toEqual([true, false]);
    dev.builder().ready();
    await starting;
  });

  test("a stop during start-up signals the waiting backend once, stops the builder, and starts nothing after", async () => {
    const { dev, starting, outcome } = await building();
    expect(await until(() => dev.backends.length === 1)).toBe(true);

    await dev.host.stop();
    await starting;

    expect(outcome.error).toBeInstanceOf(Error);
    expect(dev.backends.map((backend) => backend.signals)).toEqual([["SIGTERM"]]);
    expect(dev.builder().stopped).toBeGreaterThanOrEqual(1);
    await quiet();
    expect(dev.backends).toHaveLength(1);
  });

  test("a stop before the backend was spawned never spawns it", async () => {
    const { dev, starting } = await building();

    await dev.host.stop();
    await starting;
    await quiet();

    expect(dev.backends).toEqual([]);
  });

  test("an artifact already on disk keeps the backend behind the builder, so it never boots on the old one", async () => {
    const dev = await devHost(["hold"]);
    await writeText(artifactOf(dev), "{}\n");
    const starting = dev.host.start();
    expect(await until(() => dev.builders.length === 1)).toBe(true);
    await quiet();
    expect(dev.backends).toEqual([]);

    dev.builder().ready();
    await starting;

    expect(dev.backends).toHaveLength(1);
    expect(dev.backend().awaitsArtifact).toBe(false);
  });
});

describe("AkanAppHost on a fake clock", () => {
  isolateEnv({
    AKAN_PUBLIC_REPO_NAME: "repo",
    AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
    AKAN_PUBLIC_ENV: "local",
    AKAN_BUILDER_MAX_RSS_MB: "1",
  });

  //? Every invalidate re-arms the recycle, so only a restart from the builder gap can land inside its quiet window.
  test("skips an rss recycle that comes due while a backend restart waits out its debounce", async () => {
    const dev = await startedHost();
    const stamped = dev.nextLog("[builder-gap] stamped");
    dev.builder().away();
    await stamped;
    await writeText(dev.mainPath, "export const version = 22;\n");
    jest.useFakeTimers();
    try {
      const armed = dev.nextLog("[builder-recycle] armed");
      dev.builder().toHost(metrics(1));
      await armed;
      jest.advanceTimersByTime(700);
      const scheduled = dev.nextLog("-> restart-pending");
      dev.builder().restartReady();
      await scheduled;

      jest.advanceTimersByTime(50);

      expect(dev.logged("a dev restart is already pending")).toBe(true);
      expect(dev.builder().recycled).toEqual([]);
    } finally {
      jest.useRealTimers();
    }
  });
});
