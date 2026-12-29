// The desktop updates plugin on an app folder in a temporary "install", with a scripted relaunch and a local
// release server; the Linux layout on every OS (macOS would check a code signature).
import { afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { createHash, createPublicKey, generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir, uptime } from "node:os";
import { dirname, join } from "node:path";
import type { UpdateReportBody } from "../../../packages/core/src/kernel.ts";
import { createDispatcher } from "../../../packages/desktop/src/dispatcher.ts";
import { createLifecycle } from "../../../packages/desktop/src/lifecycle.ts";
import type { DesktopServerStatus, NativeEvent } from "../../../packages/desktop/src/plugin.ts";
import { createServerStatus } from "../../../packages/desktop/src/server.ts";
import { packTar } from "../../../packages/desktop/src/tar.ts";
import { createDesktopUpdates, type DesktopUpdatesOptions, MAX_STRIKES, type UpdatesConfig } from "../src/desktop.ts";

const APP_ID = "dev.test.updates";
const EXE = "demo";
const BUILD = 1000;

//? A download's sync(1) on Linux waits for every dirty page on the machine: drained here, it waits for its own writes.
beforeAll(async () => {
  if (process.platform === "linux") await Bun.spawn(["sync"]).exited;
}, 60_000);

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const writeApp = (
  dir: string,
  marker: string,
  {
    server = false,
    packagedAs,
    sandboxed,
    mac = false,
  }: { server?: boolean; packagedAs?: HarnessOptions["packagedAs"]; sandboxed?: true; mac?: boolean } = {},
) => {
  mkdirSync(join(dir, "resources"), { recursive: true });
  const boot = JSON.stringify({ app: { id: APP_ID, packagedAs, sandboxed }, marker });
  writeFileSync(join(dir, "resources", "boot.json"), boot);
  if (mac) {
    mkdirSync(join(dir, "Contents", "Resources"), { recursive: true });
    writeFileSync(join(dir, "Contents", "Resources", "boot.json"), boot);
  }
  if (server) writeFileSync(join(dir, "resources", "server.json"), "{}");
  writeFileSync(join(dir, EXE), "");
};
const markerOf = (dir: string) =>
  (JSON.parse(readFileSync(join(dir, "resources", "boot.json"), "utf8")) as { marker: string }).marker;

interface HarnessOptions {
  /** state.json before the plugin's setup; `app` is the installed app's folder. */
  state?: (app: string) => Record<string, unknown>;
  server?: DesktopServerStatus;
  readyTimeout?: number;
  serverBootAllowance?: number;
  serverSettle?: number;
  url?: string;
  publicKey?: string;
  /** Protocol v2 with this ring (updates.json `publicKeys`). */
  publicKeys?: string[];
  target?: string;
  /** The installed app carries a server (resources/server.json). */
  carries?: boolean;
  /** The app was installed from a package (boot.json `app.packagedAs`). */
  packagedAs?: "deb" | "pkg" | "msix";
  /** Signed for the App Sandbox (boot.json `app.sandboxed`). */
  sandboxed?: true;
  platform?: NodeJS.Platform;
  embeddedSequence?: number;
  dev?: boolean;
  /** The folder the app is installed in, when it is not a fresh temporary one. */
  root?: string;
  signatureTool?: DesktopUpdatesOptions["signatureTool"];
  windowsSigners?: string[];
  /** updates.report.url. */
  reportUrl?: string;
  /** The native shell's ops (ctx.shell); none by default, so every op is UNSUPPORTED. */
  shell?: (op: string, args?: Record<string, unknown>) => Promise<unknown>;
  /** updates.automatic, off by default here; named, `quit()` runs the app's quit hooks. */
  automatic?: boolean;
  autoCheckDelay?: number;
  /** The relaunch helper refuses (another relaunch is under way). */
  relaunchRefuses?: boolean;
  quitHookTimeout?: number;
  macosVersion?: string;
}

async function harness(options: HarnessOptions = {}) {
  const root = options.root ?? mkdtempSync(join(tmpdir(), "akan-native-updates-"));
  if (!options.root) roots.push(root);
  const install = join(root, "install");
  const app = join(install, "Renamed App");
  if (!existsSync(app))
    writeApp(app, "installed", {
      server: options.carries,
      packagedAs: options.packagedAs,
      sandboxed: options.sandboxed,
      mac: options.platform === "darwin",
    });
  const stateDir = join(root, "local", options.dev ? "akan-native-updates-debug" : "akan-native-updates");
  if (options.state) {
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(join(stateDir, "state.json"), JSON.stringify(options.state(app)));
  }
  const config: UpdatesConfig = {
    app: APP_ID,
    platform: "linux",
    nativeApi: null,
    embeddedSequence: options.embeddedSequence ?? BUILD,
    url: options.url ?? "http://127.0.0.1:1",
    publicKey: options.publicKey ?? options.publicKeys?.[0] ?? "",
    ...(options.publicKeys ? { protocol: 2, publicKeys: options.publicKeys } : {}),
    ...(options.target ? { target: options.target } : {}),
    ...(options.windowsSigners ? { windowsSigners: options.windowsSigners } : {}),
    ...(options.reportUrl ? { reportUrl: options.reportUrl } : {}),
    channel: "main",
    readyTimeout: options.readyTimeout ?? 50,
    ...(options.automatic ? {} : { automatic: false }),
  };
  const relaunches: {
    exe: string;
    moves: [string, string][];
    recover?: { script: string; name: string };
    start?: false;
  }[] = [];
  const plugin = createDesktopUpdates({
    platform: options.platform ?? "linux",
    app,
    config,
    exeName: EXE,
    serverBootAllowance: options.serverBootAllowance ?? 150,
    serverSettle: options.serverSettle ?? 20,
    autoCheckDelay: options.autoCheckDelay ?? 20,
    autoCheckInterval: 60_000,
    relaunch: async (exe, moves, recover, start = true) => {
      if (options.relaunchRefuses) throw new Error("the app is already being relaunched without these moves");
      if (options.platform !== "win32") for (const [from, to] of moves) renameSync(from, to);
      relaunches.push({ exe, moves, ...(recover ? { recover } : {}), ...(start ? {} : { start: false as const }) });
    },
    ...(options.signatureTool ? { signatureTool: options.signatureTool } : {}),
    ...(options.macosVersion ? { macosVersion: options.macosVersion } : {}),
  });
  const listeners = new Map<string, Set<(event: NativeEvent) => void>>();
  const quits: number[] = [];
  const lifecycle =
    options.automatic !== undefined
      ? createLifecycle({
          quitOnLastWindowClosed: true,
          exit: (code) => void quits.push(code),
          cancelSessionEnd: () => {},
          hideWindow: async () => {},
          ...(options.quitHookTimeout ? { quitHookTimeout: options.quitHookTimeout } : {}),
        })
      : undefined;
  const dispatcher = createDispatcher([plugin], {
    app: { id: APP_ID, name: "Test", version: "1.0.0" },
    dev: options.dev,
    appDataDir: join(root, "roaming"),
    appLocalDataDir: join(root, "local"),
    server: options.server ?? null,
    emit: () => {},
    ...(options.shell ? { shell: options.shell } : {}),
    registerFile: () => ({ url: "", mime: "", size: 0 }),
    onNativeEvent: (type, listener) => {
      const set = listeners.get(type) ?? new Set();
      listeners.set(type, set.add(listener));
      return () => set.delete(listener);
    },
    quit: (code) => void quits.push(code),
    ...(lifecycle ? { lifecycle } : {}),
  });
  await dispatcher.launched;
  const quit = () => lifecycle?.quit(0);
  const requestQuit = () => lifecycle?.requestQuit("user");
  const call = async (method: string, args?: unknown) =>
    (await dispatcher.handle(
      JSON.stringify({ v: 1, id: 1, plugin: "updates", method, ...(args !== undefined ? { args } : {}) }),
      1,
    )) as {
      ok: boolean;
      result?: unknown;
      error?: { code: string; message: string };
    };
  const fire = (type: string, event: Record<string, unknown>) => {
    for (const listener of listeners.get(type) ?? []) listener({ type, ...event });
  };
  const state = () => JSON.parse(readFileSync(join(stateDir, "state.json"), "utf8")) as Record<string, unknown>;
  return { root, install, app, stateDir, call, fire, state, relaunches, quits, quit, requestQuit };
}

/** A carried server the test moves through its states (the plugin host's ctx.server). */
const fakeServer = (options?: Parameters<typeof createServerStatus>[0]) => {
  const { status, settle, setState } = createServerStatus(options);
  const up = () => {
    settle(true);
    setState("up");
  };
  return { status, up, setState };
};

const until = async (check: () => boolean, ms = 10_000) => {
  for (const started = performance.now(); !check(); await Bun.sleep(10))
    if (performance.now() - started >= ms) throw new Error(`not so within ${ms} ms: ${check}`);
};

/** A release on trial whose app is the running build, with the app it replaced beside it. */
const onTrial = (app: string) => {
  writeApp(`${app}.previous`, "previous");
  return {
    trial: {
      bundle: "2000-aaaaaaaa",
      sequence: 2000,
      version: "2.0.0",
      tar: "0".repeat(64),
      build: BUILD,
      previous: `${app}.previous`,
      attempts: 0,
    },
    failed: [],
  };
};

describe("desktop updates: the channel a server moves this device to", () => {
  test("setChannel reads another manifest from now on, survives a restart, and null goes back to the built one", async () => {
    const asked: string[] = [];
    const feed = Bun.serve({
      port: 0,
      fetch: (req) => {
        asked.push(new URL(req.url).pathname);
        return new Response("no release", { status: 404 });
      },
    });
    try {
      const url = `http://127.0.0.1:${feed.port}/releases`;
      const { call, state, root } = await harness({ url });
      expect(await call("setChannel", { channel: "pilot" })).toMatchObject({ ok: true });
      expect(state().channel).toBe("pilot");
      expect(((await call("getState")).result as { channel: string }).channel).toBe("pilot");
      expect(await call("check")).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
      expect(asked.at(-1)).toBe(`/releases/linux-${process.arch}/pilot.json`);

      const restarted = await harness({ url, root });
      expect(((await restarted.call("getState")).result as { channel: string }).channel).toBe("pilot");
      expect(await restarted.call("setChannel", { channel: null })).toMatchObject({ ok: true });
      await restarted.call("check");
      expect(asked.at(-1)).toBe(`/releases/linux-${process.arch}/main.json`);
      for (const channel of ["../stable", "Pilot", "app", "files", "x".repeat(42)])
        expect(await restarted.call("setChannel", { channel })).toMatchObject({
          ok: false,
          error: { code: "INVALID_ARGS" },
        });
    } finally {
      feed.stop(true);
    }
  });

  test("a download of the channel the device leaves is dropped, one of the channel it stays on is kept", async () => {
    const { call, state, install } = await harness({ state: (app) => pendingOf(app, BUILD + 100) });
    expect(await call("setChannel", { channel: "main" })).toMatchObject({ ok: true });
    expect(state().pending).toMatchObject({ bundle: `${BUILD + 100}-aaaaaaaa` });
    expect(await call("setChannel", { channel: "pilot" })).toMatchObject({ ok: true });
    expect(state().pending).toBeUndefined();
    expect(readdirSync(install)).toEqual(["Renamed App"]);
    expect(await call("apply")).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });

    const back = await harness({ state: (app) => ({ ...pendingOf(app, BUILD + 100), channel: "pilot" }) });
    expect(await back.call("setChannel", { channel: null })).toMatchObject({ ok: true });
    expect(back.state().pending).toBeUndefined();
    expect(back.state().channel).toBeUndefined();
  });

  test("reset() keeps the channel setChannel() chose", async () => {
    const { call, state } = await harness({
      state: (app) => ({ ...pendingOf(app, BUILD + 100), failed: ["900-aaaaaaaa"], channel: "pilot" }),
    });
    expect(await call("reset")).toMatchObject({ ok: true });
    expect(state()).toMatchObject({ channel: "pilot", failed: [] });
    expect(state().pending).toBeUndefined();
    expect(((await call("getState")).result as { channel: string }).channel).toBe("pilot");
  });

  test("a release downloaded while setChannel() moved the device is not kept", async () => {
    const root = mkdtempSync(join(tmpdir(), "akan-native-updates-release-"));
    roots.push(root);
    let open = () => {};
    const release = serveRelease(root, { archiveGate: new Promise<void>((resolve) => (open = resolve)) });
    try {
      const { call, state, install } = await harness({ url: release.url, publicKey: release.publicKey });
      const downloaded = call("download");
      await until(() => release.archiveRequests() > 0);
      expect(await call("setChannel", { channel: "pilot" })).toMatchObject({ ok: true });
      open();
      expect(await downloaded).toMatchObject({ ok: false, error: { code: "CANCELLED" } });
      expect(state().pending).toBeUndefined();
      expect(state().failed).toEqual([]);
      expect(readdirSync(install)).toEqual(["Renamed App"]);
    } finally {
      release.stop();
    }
  });
});

describe("desktop updates: an app the next package updates", () => {
  test.each([
    ["a .deb", { packagedAs: "deb", platform: "linux" }],
    ["a .pkg", { packagedAs: "pkg", platform: "darwin" }],
    ["an .msix", { packagedAs: "msix", platform: "win32" }],
    ["an app in the App Sandbox", { sandboxed: true, platform: "darwin" }],
  ] as const)("%s asks no server, takes nothing up and refuses to replace itself", async (_, installed) => {
    const asked: string[] = [];
    using server = Bun.serve({
      port: 0,
      fetch: (req) => {
        asked.push(new URL(req.url).pathname.split("/")[1] ?? "");
        return new Response("{}");
      },
    });
    const checking = { automatic: true, autoCheckDelay: 1 };
    const { app, call, relaunches, stateDir } = await harness({
      ...installed,
      url: `http://127.0.0.1:${server.port}/package`,
      ...checking,
      //? What an install that did update itself left in this user's folder.
      state: (app) => ({ v: 1, pending: { bundle: "1.3.0-1001", sequence: 1001, staged: app } }),
    });
    expect(await call("check")).toMatchObject({ ok: true, result: { available: false, bundle: null } });
    expect(await call("getState")).toMatchObject({
      result: { bundle: null, sequence: BUILD, pending: null, trial: false, channel: "main" },
    });
    for (const method of ["download", "apply"])
      expect(await call(method)).toMatchObject({ ok: false, error: { code: "UNSUPPORTED" } });
    expect(await call("setChannel", { channel: "beta" })).toMatchObject({ error: { code: "UNSUPPORTED" } });
    expect(await call("notifyReady")).toMatchObject({ ok: true });
    //? Started after it with the same delay: once this one has asked, the package's app would have too.
    await harness({ ...checking, url: `http://127.0.0.1:${server.port}/folder` });
    await until(() => asked.includes("folder"));
    expect(new Set(asked)).toEqual(new Set(["folder"]));
    expect(relaunches).toEqual([]);
    expect(markerOf(app)).toBe("installed");
    expect(JSON.parse(readFileSync(join(stateDir, "state.json"), "utf8"))).toHaveProperty("pending");
  });
});

describe("desktop updates: the state a page reads", () => {
  test("an app no release installed reports its own build as the sequence it runs", async () => {
    const { call } = await harness({ embeddedSequence: 1797899270 });
    expect(await call("getState")).toMatchObject({ result: { bundle: null, sequence: 1797899270, trial: false } });
  });
});

describe("desktop updates: the trial of a release that carries a server", () => {
  test("a server that never comes up rolls the release back at once and keeps it for another try", async () => {
    const server = fakeServer();
    const { state, relaunches, quits, app } = await harness({
      server: server.status,
      readyTimeout: 5000,
      serverBootAllowance: 100,
      state: onTrial,
    });
    await until(() => quits.length > 0);
    expect(quits).toEqual([0]);
    const kept = join(`${app}.update-2000-aaaaaaaa`, "Renamed App");
    expect(relaunches[0]?.moves).toEqual([
      [app, kept],
      [`${app}.previous`, app],
    ]);
    expect(markerOf(app)).toBe("previous");
    expect(markerOf(kept)).toBe("installed");
    expect(state()).toMatchObject({
      failed: [],
      strikes: { "2000-aaaaaaaa": 1 },
      rolledBack: "2000-aaaaaaaa",
      pending: { bundle: "2000-aaaaaaaa", staged: kept },
    });
    expect(state().trial).toBeUndefined();
  });

  test(`a server that gives up on its ${MAX_STRIKES}rd try fails the release for good`, async () => {
    const server = fakeServer();
    const { state, relaunches, quits, app } = await harness({
      server: server.status,
      readyTimeout: 5000,
      serverBootAllowance: 5000,
      state: (app) => ({ ...onTrial(app), strikes: { "2000-aaaaaaaa": MAX_STRIKES - 1 } }),
    });
    server.setState("gaveUp");
    await until(() => quits.length > 0);
    expect(relaunches[0]?.moves[0]).toEqual([app, `${app}.failed-2000-aaaaaaaa`]);
    expect(state()).toMatchObject({ failed: ["2000-aaaaaaaa"], rolledBack: "2000-aaaaaaaa" });
    expect((state().reasons as Record<string, string>)["2000-aaaaaaaa"]).toContain("gave up");
    expect(state().pending).toBeUndefined();
    expect(state().strikes).toEqual({});
  });

  test("a server slower than readyTimeout but within its allowance confirms the release once it settled", async () => {
    const server = fakeServer();
    const { fire, call, state, quits, app } = await harness({
      server: server.status,
      readyTimeout: 50,
      serverBootAllowance: 5000,
      serverSettle: 50,
      state: onTrial,
    });
    fire("pageLoad", { event: "finished", window: 1 });
    const confirmed = call("notifyReady");
    await Bun.sleep(150);
    server.up();
    expect(await confirmed).toMatchObject({ ok: true });
    await Bun.sleep(150);
    expect(quits).toEqual([]);
    expect(state()).toMatchObject({ current: { bundle: "2000-aaaaaaaa" }, failed: [] });
    expect(state().trial).toBeUndefined();
    expect(existsSync(`${app}.previous`)).toBe(false);
  });

  test("a server that crashes right after its ready is not confirmed until it stays up", async () => {
    const server = fakeServer();
    const { call, state, quits } = await harness({
      server: server.status,
      readyTimeout: 5000,
      serverBootAllowance: 5000,
      serverSettle: 600,
      state: onTrial,
    });
    const confirmed = call("notifyReady");
    server.up();
    await Bun.sleep(30);
    server.setState("starting");
    await Bun.sleep(700);
    expect(state().trial).toBeDefined();
    server.setState("up");
    expect(await confirmed).toMatchObject({ ok: true });
    expect(state()).toMatchObject({ current: { bundle: "2000-aaaaaaaa" } });
    expect(quits).toEqual([]);
  });

  test("a server that settled and then gave up before the page confirmed rolls the release back", async () => {
    const server = fakeServer();
    const { call, state, quits } = await harness({
      server: server.status,
      readyTimeout: 5000,
      serverBootAllowance: 5000,
      state: onTrial,
    });
    server.up();
    await Bun.sleep(60);
    server.setState("restarting");
    const confirmed = call("notifyReady");
    server.setState("gaveUp");
    expect(await confirmed).toMatchObject({ ok: true });
    await until(() => quits.length > 0);
    expect(state()).toMatchObject({ strikes: { "2000-aaaaaaaa": 1 }, rolledBack: "2000-aaaaaaaa" });
    expect(state().current).toBeUndefined();
  });

  test("the process that rolled a release back takes no release until it exits, least of all that one", async () => {
    const root = mkdtempSync(join(tmpdir(), "akan-native-updates-release-"));
    roots.push(root);
    const release = serveRelease(root, { sequence: 2000, bundle: "2000-aaaaaaaa", build: BUILD });
    try {
      const server = fakeServer();
      const { call, state, relaunches, quits, app } = await harness({
        url: release.url,
        publicKey: release.publicKey,
        server: server.status,
        readyTimeout: 5000,
        serverBootAllowance: 5000,
        state: onTrial,
      });
      server.setState("gaveUp");
      await until(() => quits.length > 0);
      const kept = join(`${app}.update-2000-aaaaaaaa`, "Renamed App");
      expect(state()).toMatchObject({ pending: { bundle: "2000-aaaaaaaa", staged: kept } });
      expect(await call("getState")).toMatchObject({ result: { trial: true } });
      expect(await call("check")).toMatchObject({ ok: true, result: { available: false } });
      expect(await call("apply")).toMatchObject({ ok: false, error: { code: "NOT_ALLOWED" } });
      release.publish({ sequence: 3000, bundle: "3000-bbbbbbbb", build: 2999 });
      expect(await call("check")).toMatchObject({ ok: true, result: { available: false, bundle: "3000-bbbbbbbb" } });
      expect(await call("download")).toMatchObject({ ok: false, error: { code: "NOT_ALLOWED" } });
      expect(release.archiveRequests()).toBe(0);
      expect(relaunches).toHaveLength(1);
      expect(markerOf(app)).toBe("previous");
      expect(markerOf(kept)).toBe("installed");
      expect(state().trial).toBeUndefined();
    } finally {
      release.stop();
    }
  });

  test("a live process under the trial's PID is not a second instance of an app that carries a server", async () => {
    const server = fakeServer();
    const { state } = await harness({
      server: server.status,
      readyTimeout: 5000,
      serverBootAllowance: 5000,
      state: (app) => ({ ...onTrial(app), trial: { ...onTrial(app).trial, attempts: 1, pid: process.ppid } }),
    });
    expect(state()).toMatchObject({ trial: { attempts: 2, pid: process.pid } });
  });
});

describe("desktop updates: a release whose server migrated the database", () => {
  interface Recorded {
    session: string;
    app: string;
  }
  /** The status of a server that migrates; what it takes back is noted with the app that stood in place then. */
  const migratingServer = (app: () => string, { refuses = 0 } = {}) => {
    const { status, ...server } = fakeServer();
    const taken: Recorded[] = [];
    const takeBack = async (session: string | undefined) => {
      taken.push({ session: session ?? "", app: markerOf(app()) });
      if (taken.length <= refuses) throw new Error("the database is still open in another process");
      return true;
    };
    return { ...server, taken, status: Object.assign(Object.create(status) as DesktopServerStatus, { takeBack }) };
  };

  test("a rollback puts its data back before the older app is in place", async () => {
    let installed = "";
    const server = migratingServer(() => installed);
    const { state, quits, app } = await harness({
      server: server.status,
      readyTimeout: 5000,
      serverBootAllowance: 5000,
      state: (app) => {
        installed = app;
        return onTrial(app);
      },
    });
    expect(state()).toMatchObject({ trial: { session: server.status.session } });
    server.setState("gaveUp");
    await until(() => quits.length > 0);
    expect(server.taken).toEqual([{ session: server.status.session, app: "installed" }]);
    expect(markerOf(app)).toBe("previous");
  });

  test("a trial that was cut off goes on for its first start, which its last one is taken back to", async () => {
    let installed = "";
    const cutOff = (attempts: number) => (app: string) => {
      installed = app;
      return { ...onTrial(app), trial: { ...onTrial(app).trial, attempts, pid: 1, session: "the first start" } };
    };
    const second = migratingServer(() => installed);
    const { state } = await harness({ server: second.status, state: cutOff(1), readyTimeout: 5000 });
    expect(state()).toMatchObject({ trial: { attempts: 2, session: "the first start" }, failed: [] });
    expect(second.status.session).toBe("the first start");
    expect(second.taken).toEqual([]);

    const fourth = migratingServer(() => installed);
    const { app } = await harness({ server: fourth.status, state: cutOff(3), readyTimeout: 5000 });
    expect(fourth.taken).toEqual([{ session: "the first start", app: "installed" }]);
    expect(markerOf(app)).toBe("previous");
  });

  test("a rollback cut short, or refused by a database still open, is made again at the next start", async () => {
    let installed = "";
    const server = migratingServer(() => installed, { refuses: 1 });
    const { state, app, root } = await harness({
      server: server.status,
      readyTimeout: 5000,
      state: (app) => {
        installed = app;
        return { ...onTrial(app), trial: { ...onTrial(app).trial, attempts: 3, pid: 1, session: "the first start" } };
      },
    });
    await until(() => state().trial === undefined);
    expect(markerOf(app)).toBe("installed");
    expect(state()).toMatchObject({ rollback: { attempts: 1, session: "the first start" } });

    const next = migratingServer(() => installed);
    await harness({ server: next.status, root });
    expect(next.taken).toEqual([{ session: "the first start", app: "installed" }]);
    expect(markerOf(app)).toBe("previous");
  });

  test("an app left without its server by a rollback that failed is started again", async () => {
    let installed = "";
    const server = migratingServer(() => installed, { refuses: 1 });
    const { relaunches, quits, app } = await harness({
      server: server.status,
      readyTimeout: 5000,
      serverBootAllowance: 5000,
      state: (app) => {
        installed = app;
        return onTrial(app);
      },
    });
    server.setState("gaveUp");
    server.setState("stopped");
    await until(() => quits.length > 0);
    expect(relaunches).toEqual([{ exe: join(app, EXE), moves: [] }]);
    expect(markerOf(app)).toBe("installed");
  });
});

describe("desktop updates: while a release is on trial", () => {
  test("an app closed before its release was confirmed runs it on trial again, and a later start confirms it", async () => {
    const closed = await harness({ readyTimeout: 5000, state: onTrial });
    expect(closed.state()).toMatchObject({ trial: { bundle: "2000-aaaaaaaa", attempts: 1 }, failed: [] });
    const again = await harness({ readyTimeout: 5000, root: closed.root });
    expect(again.state()).toMatchObject({ trial: { bundle: "2000-aaaaaaaa", attempts: 2 }, failed: [] });
    const third = await harness({ readyTimeout: 5000, root: closed.root });
    expect(third.state()).toMatchObject({ trial: { bundle: "2000-aaaaaaaa", attempts: 3 }, failed: [] });
    expect([closed, again, third].flatMap(({ quits, relaunches }) => [...quits, ...relaunches])).toEqual([]);
    expect(markerOf(third.app)).toBe("installed");
    expect(await third.call("notifyReady")).toMatchObject({ ok: true });
    expect(third.state()).toMatchObject({ current: { bundle: "2000-aaaaaaaa" }, failed: [] });
    expect(third.state().trial).toBeUndefined();
  });

  test("a release that never confirmed in three starts is given up at the next", async () => {
    const first = await harness({ readyTimeout: 5000, state: onTrial });
    for (const start of [2, 3]) {
      const { state } = await harness({ readyTimeout: 5000, root: first.root });
      expect(state()).toMatchObject({ trial: { attempts: start }, failed: [] });
    }
    const { state, relaunches, app } = await harness({ readyTimeout: 5000, root: first.root });
    await until(() => state().trial === undefined && relaunches.length > 0);
    expect(state()).toMatchObject({ failed: ["2000-aaaaaaaa"], rolledBack: "2000-aaaaaaaa" });
    expect(markerOf(app)).toBe("previous");
  });

  test("a release whose page ran out its time is given up in that start, also after one that was closed early", async () => {
    const closed = await harness({ readyTimeout: 5000, state: onTrial });
    const { state, fire, quits, app } = await harness({ readyTimeout: 20, root: closed.root });
    fire("pageLoad", { event: "finished" });
    await until(() => quits.length > 0);
    expect(state()).toMatchObject({ failed: ["2000-aaaaaaaa"], rolledBack: "2000-aaaaaaaa" });
    expect(markerOf(app)).toBe("previous");
  });

  test("its own release is not newer than itself, and nothing is applied over it", async () => {
    const root = mkdtempSync(join(tmpdir(), "akan-native-updates-release-"));
    roots.push(root);
    const release = serveRelease(root, { sequence: 2000, bundle: "2000-aaaaaaaa", build: BUILD });
    try {
      const { call, app } = await harness({
        url: release.url,
        publicKey: release.publicKey,
        readyTimeout: 5000,
        state: (app) => ({ ...onTrial(app), ...pendingOf(app, 3000), failed: [] }),
      });
      expect(await call("getState")).toMatchObject({ result: { trial: true, bundle: "2000-aaaaaaaa" } });
      expect(await call("check")).toMatchObject({ ok: true, result: { available: false } });
      expect(await call("download")).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
      expect(release.archiveRequests()).toBe(0);
      expect(await call("apply")).toMatchObject({ ok: false, error: { code: "NOT_ALLOWED" } });
      expect(markerOf(`${app}.previous`)).toBe("previous");
    } finally {
      release.stop();
    }
  });

  test("the release this binary was built from is not newer, though no entry names it", async () => {
    const root = mkdtempSync(join(tmpdir(), "akan-native-updates-release-"));
    roots.push(root);
    const key = newKey();
    const v1 = serveRelease(root, { sequence: 2000, bundle: "2000-aaaaaaaa", build: BUILD });
    const v2 = serveRelease(root, { sequence: 2000, bundle: "2000-aaaaaaaa", build: BUILD, signer: key });
    try {
      for (const options of [
        { url: v1.url, publicKey: v1.publicKey },
        { url: v2.url, publicKeys: [rawKey(key)] },
      ]) {
        const { call, state } = await harness({
          ...options,
          state: (app) => {
            const { pending } = pendingOf(app, 2000);
            return { pending: { ...pending, bundle: "2000-aaaaaaaa", build: BUILD }, failed: [] };
          },
        });
        expect(state().pending).toBeUndefined();
        expect(await call("check")).toMatchObject({ ok: true, result: { available: false } });
        expect(await call("download")).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
      }
      expect(v1.archiveRequests() + v2.archiveRequests()).toBe(0);
    } finally {
      v1.stop();
      v2.stop();
    }
  });

  test("a process under the recorded PID from before a reboot is not the trial", async () => {
    const { state } = await harness({
      state: (app) => ({
        ...onTrial(app),
        trial: { ...onTrial(app).trial, attempts: 1, pid: process.ppid, boot: 1 },
      }),
    });
    expect(state()).toMatchObject({ trial: { attempts: 2, pid: process.pid } });
  });

  test("a process under the recorded PID of this boot is a second instance, which leaves the trial alone", async () => {
    const { state, quits } = await harness({
      state: (app) => ({ ...onTrial(app), trial: { ...onTrial(app).trial, attempts: 1, pid: process.ppid } }),
    });
    await Bun.sleep(100);
    expect(quits).toEqual([]);
    expect(state()).toMatchObject({ trial: { bundle: "2000-aaaaaaaa", attempts: 1 } });
  });

  test("reset() keeps the trial it cannot undo", async () => {
    const { call, state } = await harness({ readyTimeout: 5000, state: onTrial });
    expect(await call("reset")).toMatchObject({ ok: true });
    expect(state()).toMatchObject({ trial: { bundle: "2000-aaaaaaaa" }, failed: [] });
  });
});

const pendingOf = (app: string, sequence: number) => {
  const bundle = `${sequence}-aaaaaaaa`;
  const staged = join(`${app}.update-${bundle}`, "Sample");
  writeApp(staged, "downloaded");
  return {
    pending: { bundle, sequence, version: "0.9.0", tar: "0".repeat(64), build: sequence, staged },
    failed: [],
  };
};

describe("desktop updates: what a restart finds", () => {
  test("a swap the Windows helper put back waits for the next apply, and fails the release on its last try", async () => {
    const trialOf = (app: string, strikes: number) => {
      const staged = join(`${app}.update-2000-aaaaaaaa`, "Sample");
      writeApp(staged, "downloaded");
      const { trial } = onTrial(app);
      rmSync(trial.previous, { recursive: true, force: true }); // the helper moved it back
      return {
        trial: { ...trial, build: 2000, from: BUILD, staged },
        failed: [],
        ...(strikes ? { strikes: { "2000-aaaaaaaa": strikes } } : {}),
      };
    };
    const first = await harness({ state: (app) => trialOf(app, 0) });
    expect(first.state()).toMatchObject({
      failed: [],
      strikes: { "2000-aaaaaaaa": 1 },
      pending: { bundle: "2000-aaaaaaaa", staged: join(`${first.app}.update-2000-aaaaaaaa`, "Sample") },
    });
    expect(first.state().trial).toBeUndefined();
    expect(existsSync(join(`${first.app}.update-2000-aaaaaaaa`, "Sample", EXE))).toBe(true);

    const last = await harness({ state: (app) => trialOf(app, MAX_STRIKES - 1) });
    expect(last.state()).toMatchObject({ failed: ["2000-aaaaaaaa"] });
    expect(last.state().pending).toBeUndefined();
    expect(readdirSync(last.install)).toEqual(["Renamed App"]);
  });

  test("a rollback whose moves did not happen is made again by the failed build", async () => {
    const { relaunches, state, app } = await harness({
      embeddedSequence: 2000,
      state: (app) => {
        writeApp(`${app}.previous`, "previous");
        return {
          failed: ["2000-aaaaaaaa"],
          rolledBack: "2000-aaaaaaaa",
          rollback: { build: 2000, previous: `${app}.previous`, to: `${app}.failed-2000-aaaaaaaa`, attempts: 1 },
        };
      },
    });
    expect(relaunches[0]?.moves).toEqual([
      [app, `${app}.failed-2000-aaaaaaaa`],
      [`${app}.previous`, app],
    ]);
    expect(markerOf(app)).toBe("previous");
    expect(state()).toMatchObject({ rollback: { attempts: 2 } });
  });

  test("a rollback made again keeps the release it moves back for another try, and what the trial counted", async () => {
    const first = await harness({
      embeddedSequence: 2000,
      state: (app) => {
        writeApp(`${app}.previous`, "previous");
        const kept = join(`${app}.update-2000-aaaaaaaa`, "Renamed App");
        mkdirSync(dirname(kept), { recursive: true });
        return {
          pending: {
            bundle: "2000-aaaaaaaa",
            sequence: 2000,
            version: "2.0.0",
            tar: "0".repeat(64),
            build: 2000,
            staged: kept,
          },
          failed: [],
          strikes: { "2000-aaaaaaaa": 1 },
          rolledBack: "2000-aaaaaaaa",
          rollback: { build: 2000, previous: `${app}.previous`, to: kept, attempts: 1 },
          installed: BUILD,
        };
      },
    });
    const kept = join(`${first.app}.update-2000-aaaaaaaa`, "Renamed App");
    expect(first.relaunches[0]?.moves).toEqual([
      [first.app, kept],
      [`${first.app}.previous`, first.app],
    ]);
    expect(markerOf(kept)).toBe("installed");
    expect(first.state()).toMatchObject({
      pending: { bundle: "2000-aaaaaaaa", staged: kept },
      strikes: { "2000-aaaaaaaa": 1 },
      installed: BUILD,
    });

    const restarted = await harness({ root: first.root });
    expect(restarted.state()).toMatchObject({
      pending: { bundle: "2000-aaaaaaaa", staged: kept },
      strikes: { "2000-aaaaaaaa": 1 },
    });
    expect(readdirSync(restarted.install).sort()).toEqual(["Renamed App", "Renamed App.update-2000-aaaaaaaa"]);
  });

  test("an app installed again forgets the releases the earlier install refused", async () => {
    const { state } = await harness({
      embeddedSequence: BUILD + 5,
      state: () => ({ failed: ["2000-aaaaaaaa"], reasons: { "2000-aaaaaaaa": "x" }, installed: BUILD }),
    });
    expect(state()).toMatchObject({ failed: [], installed: BUILD + 5 });
  });

  test("an unreadable state.json falls back to the one it replaced", async () => {
    const { state, stateDir } = await harness({
      state: (app) => ({ ...onTrial(app), trial: { ...onTrial(app).trial, attempts: 3 } }),
    });
    await until(() => state().trial === undefined);
    writeFileSync(join(stateDir, "state.json"), "");
    const again = await harness({ root: dirname(dirname(stateDir)) });
    expect(again.state()).toMatchObject({ failed: ["2000-aaaaaaaa"] });
  });

  test("the .previous a confirmed release could not remove goes at the next start, and only then", async () => {
    const entry = { bundle: "2000-aaaaaaaa", sequence: 2000, version: "2.0.0", tar: "0".repeat(64), build: BUILD };
    const confirmed = await harness({
      state: (app) => {
        writeApp(`${app}.previous`, "previous");
        return { current: entry, failed: [] };
      },
    });
    expect(readdirSync(confirmed.install)).toEqual(["Renamed App"]);
    const stuck = await harness({
      embeddedSequence: 3000,
      state: (app) => {
        writeApp(`${app}.previous`, "previous");
        return { current: entry, failed: ["3000-aaaaaaaa"] };
      },
    });
    expect(readdirSync(stuck.install).sort()).toEqual(["Renamed App", "Renamed App.previous"]);
  });

  test("a debug build keeps its own record beside the release app's", async () => {
    const { state, stateDir } = await harness({ dev: true, state: (app) => pendingOf(app, BUILD + 100) });
    expect(stateDir.endsWith("akan-native-updates-debug")).toBe(true);
    expect(state().pending).toMatchObject({ bundle: `${BUILD + 100}-aaaaaaaa` });
  });

  test("a trial whose app is gone because another build was installed is dropped, not failed", async () => {
    const { state } = await harness({
      state: (app) => ({ trial: { ...onTrial(app).trial, build: 2000, from: 500 }, failed: [] }),
    });
    expect(state()).toMatchObject({ failed: [] });
    expect(state().trial).toBeUndefined();
  });

  test("a download left from before a reinstall at a newer build is dropped with its folder", async () => {
    const { state, call, install } = await harness({ state: (app) => pendingOf(app, BUILD - 100) });
    expect(state().pending).toBeUndefined();
    expect(readdirSync(install)).toEqual(["Renamed App"]);
    expect(await call("apply")).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
  });

  test("a download newer than this app stays ready to apply", async () => {
    const { state, install } = await harness({ state: (app) => pendingOf(app, BUILD + 100) });
    expect(state().pending).toMatchObject({ bundle: `${BUILD + 100}-aaaaaaaa` });
    expect(readdirSync(install).sort()).toEqual(["Renamed App", `Renamed App.update-${BUILD + 100}-aaaaaaaa`]);
  });
});

interface ReleaseOptions {
  /** The release's app carries a server. */
  carries?: boolean;
  /** What the manifest says about it; absent in a manifest published before it said. */
  server?: boolean;
  sequence?: number;
  bundle?: string;
  build?: number;
  /** Holds the archive's answer until this resolves. */
  archiveGate?: Promise<unknown>;
  /** The release is a macOS app, "Sample.app". */
  mac?: boolean;
  /** The first macOS the manifest says the release opens on, and the one its Info.plist says. */
  minimumOs?: string;
  opensOn?: string;
  /** Protocol v2: the envelope `<os>-<arch>/main/app.json` signed by `signer`, and no v1 pair. */
  signer?: KeyObject;
  target?: string;
  revokeKeys?: string[];
  resetSequence?: boolean;
  expiresAt?: unknown;
  /** Names of files the release's page has. */
  pageFiles?: string[];
  /** The tar ends inside its last file. */
  damaged?: boolean;
  /** An envelope other than the one `signer` seals. */
  envelope?: (manifest: Uint8Array) => { manifest: string; keyId: string; signature: string };
}

const rawKey = (key: KeyObject) =>
  createPublicKey(key).export({ format: "der", type: "spki" }).subarray(12).toString("base64");
const keyIdOf = (raw: string) =>
  createHash("sha256").update(Buffer.from(raw, "base64")).digest().subarray(0, 8).toString("hex");
const newKey = () => generateKeyPairSync("ed25519").privateKey;

/** A macOS app as a release carries it: its executable, and the Info.plist naming the app. */
const writeMacApp = (dir: string, opensOn?: string) => {
  mkdirSync(join(dir, "Contents", "MacOS"), { recursive: true });
  mkdirSync(join(dir, "Contents", "Resources"), { recursive: true });
  writeFileSync(join(dir, "Contents", "MacOS", EXE), "");
  writeFileSync(
    join(dir, "Contents", "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${APP_ID}</string>${opensOn ? `<key>LSMinimumSystemVersion</key><string>${opensOn}</string>` : ""}</dict></plist>
`,
  );
};

/**
 * Serves one signed release of the app, built as "Sample" (the tar's top folder is the build's app name); `publish`
 * replaces it with another.
 */
function serveRelease(root: string, options: ReleaseOptions = {}) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  let files = releaseFiles(root, options, privateKey);
  let archiveRequests = 0;
  let requests = 0;
  const host = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      requests++;
      const path = new URL(request.url).pathname;
      const body = files[path];
      if (path.endsWith(".tar.gz")) {
        archiveRequests++;
        await options.archiveGate;
      }
      return body === undefined ? new Response("", { status: 404 }) : new Response(body);
    },
  });
  return {
    url: `http://127.0.0.1:${host.port}`,
    publicKey: publicKey.export({ format: "der", type: "spki" }).subarray(12).toString("base64"),
    archiveRequests: () => archiveRequests,
    requests: () => requests,
    publish: (next: ReleaseOptions) => {
      files = releaseFiles(root, next, privateKey);
    },
    stop: () => host.stop(true),
  };
}

function releaseFiles(
  root: string,
  {
    carries = false,
    server,
    sequence = 2000,
    bundle = "2000-abcdef12",
    build = 1999,
    mac = false,
    minimumOs,
    opensOn,
    signer,
    target,
    revokeKeys,
    resetSequence,
    expiresAt,
    envelope,
    pageFiles = [],
    damaged,
  }: ReleaseOptions,
  privateKey: KeyObject,
): Record<string, Blob> {
  const built = join(root, "built");
  const name = mac ? "Sample.app" : "Sample";
  if (mac) writeMacApp(join(built, name), opensOn);
  else writeApp(join(built, name), "new", { server: carries });
  for (const file of pageFiles) {
    mkdirSync(join(built, name, "resources", "app"), { recursive: true });
    writeFileSync(join(built, name, "resources", "app", file), file);
  }
  const whole = packTar(join(built, name), name, mac ? "macos" : "linux");
  const tar = damaged ? whole.subarray(0, 512 * 2 + 10) : whole;
  const gz = Bun.gzipSync(tar);
  const hash = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
  const v2 = !!(signer || envelope);
  const manifest = new TextEncoder().encode(
    JSON.stringify({
      schema: v2 ? 2 : 1,
      kind: "app",
      app: APP_ID,
      platform: "linux",
      channel: "main",
      sequence,
      bundle,
      version: "2.0.0",
      build,
      arch: process.arch,
      archive: { sha256: hash(tar), url: "app/release.tar.gz", size: gz.length, gzSha256: hash(gz) },
      ...(server === undefined ? {} : { server }),
      ...(minimumOs === undefined ? {} : { minimumOs }),
      ...(target === undefined ? {} : { target }),
      ...(revokeKeys ? { revokeKeys } : {}),
      ...(resetSequence === undefined ? {} : { resetSequence }),
      ...(expiresAt === undefined ? {} : { expiresAt }),
    }),
  );
  const base = `/linux-${process.arch}`;
  const sealed = (key: KeyObject) => ({
    manifest: Buffer.from(manifest).toString("base64"),
    keyId: keyIdOf(rawKey(key)),
    signature: sign(null, manifest, key).toString("base64"),
  });
  const signed = v2
    ? {
        [`${base}/main/app.json`]: new Blob([
          JSON.stringify(envelope ? envelope(manifest) : sealed(signer as KeyObject)),
        ]),
      }
    : {
        [`${base}/main.json`]: new Blob([manifest]),
        [`${base}/main.json.sig`]: new Blob([sign(null, manifest, privateKey).toString("base64")]),
      };
  return { ...signed, [`${base}/app/release.tar.gz`]: new Blob([gz]) };
}

//? An unsigned Windows build, as PowerShell answers for it: apply and quit check a download's signer again.
const unsignedWindows: DesktopUpdatesOptions["signatureTool"] = async () => ({
  code: 0,
  output: "akan-signer: unsigned\r\n",
});

describe("desktop updates: download and apply", () => {
  test("an app installed under another name than the build's takes the release under its own name", async () => {
    const root = mkdtempSync(join(tmpdir(), "akan-native-updates-release-"));
    roots.push(root);
    const release = serveRelease(root);
    try {
      const { call, state, relaunches, quits, app, install } = await harness({
        url: release.url,
        publicKey: release.publicKey,
      });
      expect(await call("check")).toMatchObject({ ok: true, result: { available: true, bundle: "2000-abcdef12" } });
      expect(await call("download")).toMatchObject({ ok: true, result: { bundle: "2000-abcdef12" } });
      expect(state().pending).toMatchObject({ staged: join(`${app}.update-2000-abcdef12`, "Sample") });
      expect(await call("apply")).toMatchObject({ ok: true });
      await until(() => quits.length > 0);
      expect(relaunches).toEqual([{ exe: join(app, EXE), moves: [] }]);
      expect(markerOf(app)).toBe("new");
      expect(markerOf(`${app}.previous`)).toBe("installed");
      expect(readdirSync(install).sort()).toEqual(["Renamed App", "Renamed App.previous"]);
      expect(state().trial).toMatchObject({ bundle: "2000-abcdef12", build: 1999 });
    } finally {
      release.stop();
    }
  });

  test("a release's files keep their names in another alphabet", async () => {
    const root = mkdtempSync(join(tmpdir(), "akan-native-updates-release-"));
    roots.push(root);
    const pageFiles = ["안내.txt", "é.txt", "ü.txt".normalize("NFD"), "Привет.txt", `${"가나다".repeat(20)}.txt`];
    const release = serveRelease(root, { pageFiles });
    try {
      const { call, state } = await harness({ url: release.url, publicKey: release.publicKey });
      expect(await call("download")).toMatchObject({ ok: true });
      const { staged } = state().pending as { staged: string };
      const page = join(staged, "resources", "app");
      expect(readdirSync(page).sort()).toEqual([...pageFiles].sort());
      for (const file of pageFiles) expect(readFileSync(join(page, file), "utf8")).toBe(file);
    } finally {
      release.stop();
    }
  });

  test("a release that cannot be unpacked is said to be, and leaves the app alone", async () => {
    const root = mkdtempSync(join(tmpdir(), "akan-native-updates-release-"));
    roots.push(root);
    const release = serveRelease(root, { damaged: true });
    try {
      const { call, state, app } = await harness({ url: release.url, publicKey: release.publicKey });
      const refused = await call("download");
      expect(refused.error?.message).toContain("the release could not be unpacked: it is cut short");
      expect(state().pending).toBeUndefined();
      expect(markerOf(app)).toBe("installed");
    } finally {
      release.stop();
    }
  });

  for (const carries of [true, false])
    test(`an app that carries ${carries ? "a" : "no"} server refuses before downloading a release whose manifest says it carries ${carries ? "none" : "one"}`, async () => {
      const root = mkdtempSync(join(tmpdir(), "akan-native-updates-release-"));
      roots.push(root);
      const release = serveRelease(root, { carries: !carries, server: !carries });
      try {
        const { call, state, install } = await harness({ url: release.url, publicKey: release.publicKey, carries });
        expect(await call("check")).toMatchObject({ ok: true, result: { available: false } });
        const refused = await call("download");
        expect(refused).toMatchObject({ ok: false, error: { code: "NOT_ALLOWED" } });
        expect(refused.error?.message).toContain(carries ? "carries no server" : "carries a server");
        expect(release.archiveRequests()).toBe(0);
        expect(state().failed ?? []).toEqual([]);
        expect(readdirSync(install)).toEqual(["Renamed App"]);
      } finally {
        release.stop();
      }
    });

  for (const carries of [true, false])
    test(`an app that carries ${carries ? "a" : "no"} server refuses a release that carries ${carries ? "none" : "one"}, once`, async () => {
      const root = mkdtempSync(join(tmpdir(), "akan-native-updates-release-"));
      roots.push(root);
      const release = serveRelease(root, { carries: !carries });
      try {
        const { call, state, install } = await harness({ url: release.url, publicKey: release.publicKey, carries });
        const refused = await call("download");
        expect(refused).toMatchObject({ ok: false, error: { code: "NOT_ALLOWED" } });
        expect(refused.error?.message).toContain(carries ? "carries no server" : "carries a server");
        expect(state().failed).toEqual(["2000-abcdef12"]);
        expect(state().pending).toBeUndefined();
        expect(readdirSync(install)).toEqual(["Renamed App"]);
        expect(await call("check")).toMatchObject({ ok: true, result: { available: false } });
      } finally {
        release.stop();
      }
    });

  test("a trial confirmed while a download ran stays confirmed", async () => {
    const root = mkdtempSync(join(tmpdir(), "akan-native-updates-release-"));
    roots.push(root);
    let open = () => {};
    const release = serveRelease(root, { archiveGate: new Promise<void>((resolve) => (open = resolve)) });
    try {
      const { call, state, stateDir } = await harness({ url: release.url, publicKey: release.publicKey });
      const downloaded = call("download");
      await until(() => release.archiveRequests() > 0);
      const confirmed = {
        bundle: "1500-bbbbbbbb",
        sequence: 1500,
        version: "1.5.0",
        tar: "1".repeat(64),
        build: BUILD,
      };
      writeFileSync(join(stateDir, "state.json"), JSON.stringify({ current: confirmed, failed: [] }));
      open();
      expect(await downloaded).toMatchObject({ ok: true });
      expect(state()).toMatchObject({ current: confirmed, pending: { bundle: "2000-abcdef12" } });
    } finally {
      release.stop();
    }
  });

  test("an app installed where this user cannot write is told so before anything is downloaded", async () => {
    if (process.platform === "win32" || process.getuid?.() === 0) return;
    const root = mkdtempSync(join(tmpdir(), "akan-native-updates-release-"));
    roots.push(root);
    const release = serveRelease(root);
    const { call, install } = await harness({ url: release.url, publicKey: release.publicKey });
    chmodSync(install, 0o555);
    try {
      const refused = await call("download");
      expect(refused).toMatchObject({ ok: false, error: { code: "NOT_ALLOWED" } });
      expect(release.archiveRequests()).toBe(0);
    } finally {
      chmodSync(install, 0o755);
      release.stop();
    }
  });

  test("apply refuses a download whose server presence is not this app's", async () => {
    const { call, state, install } = await harness({
      carries: true,
      state: (app) => pendingOf(app, BUILD + 100),
    });
    expect(await call("apply")).toMatchObject({ ok: false, error: { code: "NOT_ALLOWED" } });
    expect(state()).toMatchObject({ failed: [`${BUILD + 100}-aaaaaaaa`] });
    expect(state().pending).toBeUndefined();
    expect(readdirSync(install)).toEqual(["Renamed App"]);
  });

  test("Windows hands the helper the moves with a recovery for a swap cut short", async () => {
    const { call, relaunches, state, app } = await harness({
      platform: "win32",
      signatureTool: unsignedWindows,
      state: (app) => pendingOf(app, BUILD + 100),
    });
    expect(await call("apply")).toMatchObject({ ok: true });
    expect(relaunches[0]?.moves).toEqual([
      [app, `${app}.previous`],
      [join(`${app}.update-${BUILD + 100}-aaaaaaaa`, "Sample"), app],
    ]);
    expect(relaunches[0]?.recover?.name).toBe(`akan-native-update ${APP_ID}`);
    expect(state()).toMatchObject({
      trial: { from: BUILD, staged: join(`${app}.update-${BUILD + 100}-aaaaaaaa`, "Sample") },
    });
  });
});

describe("desktop updates: a channel gone back to an earlier build (publish-update --republish)", () => {
  const releaseRoot = () => {
    const root = mkdtempSync(join(tmpdir(), "akan-native-updates-release-"));
    roots.push(root);
    return root;
  };
  const LATER = { sequence: 2000, bundle: "2.0.0-2000", build: 1999 };
  const BACK = { sequence: 3000, bundle: "1.0.0-3000", build: BUILD };

  for (const protocol of [1, 2])
    test(`an install that took a later release goes back to the build its installer put there (v${protocol})`, async () => {
      const signer = protocol === 2 ? newKey() : undefined;
      const release = serveRelease(releaseRoot(), { ...LATER, signer });
      try {
        const feed = {
          url: release.url,
          publicKey: release.publicKey,
          readyTimeout: 5000,
          ...(signer ? { publicKeys: [rawKey(signer)] } : {}),
        };
        const installed = await harness(feed);
        expect(await installed.call("download")).toMatchObject({ ok: true });
        expect(await installed.call("apply")).toMatchObject({ ok: true });
        const { root } = installed;
        const later = await harness({ ...feed, root, embeddedSequence: LATER.build });
        expect(await later.call("notifyReady")).toMatchObject({ ok: true });

        release.publish({ ...BACK, signer });
        expect(await later.call("check")).toMatchObject({ result: { available: true, bundle: BACK.bundle } });
        expect(await later.call("download")).toMatchObject({ ok: true });
        expect(await later.call("apply")).toMatchObject({ ok: true });
        const back = await harness({ ...feed, root, embeddedSequence: BUILD });
        expect(await back.call("notifyReady")).toMatchObject({ ok: true });
        expect(await back.call("getState")).toMatchObject({ result: { bundle: BACK.bundle, trial: false } });
        expect(await back.call("check")).toMatchObject({ result: { available: false } });
        release.publish({ ...LATER, signer });
        expect(await back.call("check")).toMatchObject({ result: { available: false } });
      } finally {
        release.stop();
      }
    });

  for (const method of ["check", "download"])
    test(`${method}() drops a withdrawn release that was downloaded and not yet installed`, async () => {
      const signer = newKey();
      const release = serveRelease(releaseRoot(), { ...LATER, signer });
      try {
        const { call, state, install, quit, app } = await harness({
          url: release.url,
          publicKeys: [rawKey(signer)],
          automatic: true,
          autoCheckDelay: 60_000,
        });
        expect(await call("download")).toMatchObject({ ok: true });
        //? The build's own first release, replayed: older than the download, so it withdraws nothing.
        release.publish({ sequence: 1500, bundle: "1.0.0-1500", build: BUILD, signer });
        await call(method);
        expect(state().pending).toMatchObject({ bundle: LATER.bundle });

        release.publish({ ...BACK, signer });
        const answer = await call(method);
        if (method === "check") expect(answer).toMatchObject({ ok: true, result: { available: false } });
        else expect(answer).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
        expect(state().pending).toBeUndefined();
        expect(state().failed).toEqual([]);
        expect(readdirSync(install)).toEqual(["Renamed App"]);
        await quit();
        expect(markerOf(app)).toBe("installed");
      } finally {
        release.stop();
      }
    });
});

describe("desktop updates: by itself (updates.automatic)", () => {
  const releaseRoot = () => {
    const root = mkdtempSync(join(tmpdir(), "akan-native-updates-release-"));
    roots.push(root);
    return root;
  };

  test("downloads a release soon after the start and moves it into place as the app quits; the next launch tries it", async () => {
    const release = serveRelease(releaseRoot());
    try {
      const { root, state, quit, quits, relaunches, app, install, stateDir } = await harness({
        url: release.url,
        publicKey: release.publicKey,
        automatic: true,
      });
      await until(() => existsSync(join(stateDir, "state.json")) && state().pending !== undefined);
      expect(state().pending).toMatchObject({ bundle: "2000-abcdef12" });
      expect(markerOf(app)).toBe("installed");
      await quit();
      expect(quits).toEqual([0]);
      expect(relaunches).toEqual([]);
      expect(markerOf(app)).toBe("new");
      expect(markerOf(`${app}.previous`)).toBe("installed");
      expect(readdirSync(install).sort()).toEqual(["Renamed App", "Renamed App.previous"]);
      expect(state()).toMatchObject({ trial: { bundle: "2000-abcdef12", build: 1999, attempts: 0 } });
      expect(state().pending).toBeUndefined();
      expect(existsSync(join(stateDir, "automatic.json"))).toBe(false);
      const next = await harness({ root, url: release.url, publicKey: release.publicKey, embeddedSequence: 1999 });
      expect(await next.call("getState")).toMatchObject({ result: { trial: true, bundle: "2000-abcdef12" } });
      expect(await next.call("notifyReady")).toMatchObject({ ok: true });
      expect(next.state()).toMatchObject({ current: { bundle: "2000-abcdef12" } });
      expect(existsSync(`${app}.previous`)).toBe(false);
    } finally {
      release.stop();
    }
  });

  test("a page's download while the background one runs is answered with it", async () => {
    let open = () => {};
    const release = serveRelease(releaseRoot(), { archiveGate: new Promise<void>((resolve) => (open = resolve)) });
    try {
      const { call, quit } = await harness({ url: release.url, publicKey: release.publicKey, automatic: true });
      await until(() => release.archiveRequests() > 0);
      const page = call("download");
      open();
      expect(await page).toMatchObject({ ok: true, result: { bundle: "2000-abcdef12" } });
      expect(release.archiveRequests()).toBe(1);
      await quit();
    } finally {
      release.stop();
    }
  });

  test("looks for nothing while a release is on trial, nor installs over it at quit; once confirmed it does", async () => {
    const release = serveRelease(releaseRoot(), { sequence: 3000, bundle: "3000-abcdef12", build: 2999 });
    try {
      const { call, quit, state, app } = await harness({
        url: release.url,
        publicKey: release.publicKey,
        automatic: true,
        readyTimeout: 5000,
        state: onTrial,
      });
      await Bun.sleep(100);
      expect(release.requests()).toBe(0);
      expect(await call("notifyReady")).toMatchObject({ ok: true });
      await until(() => state().pending !== undefined);
      expect(state()).toMatchObject({ current: { bundle: "2000-aaaaaaaa" }, pending: { bundle: "3000-abcdef12" } });
      await quit();
      expect(markerOf(app)).toBe("new");
      expect(markerOf(`${app}.previous`)).toBe("installed");
    } finally {
      release.stop();
    }
    const { quit, state, app } = await harness({
      automatic: true,
      autoCheckDelay: 60_000,
      readyTimeout: 5000,
      state: (app) => ({ ...onTrial(app), ...pendingOf(app, 3000), failed: [] }),
    });
    await quit();
    expect(markerOf(app)).toBe("installed");
    expect(markerOf(`${app}.previous`)).toBe("previous");
    expect(state()).toMatchObject({ trial: { bundle: "2000-aaaaaaaa" }, pending: { bundle: "3000-aaaaaaaa" } });
  });

  for (const options of [{ automatic: false }, { automatic: true, dev: true }])
    test(`${options.dev ? "a debug build" : "updates.automatic false"} looks for nothing and installs nothing at quit`, async () => {
      const release = serveRelease(releaseRoot());
      try {
        const { quit, state, app } = await harness({
          url: release.url,
          publicKey: release.publicKey,
          ...options,
          state: (app) => pendingOf(app, 3000),
        });
        await Bun.sleep(100);
        await quit();
        expect(release.requests()).toBe(0);
        expect(markerOf(app)).toBe("installed");
        expect(state().pending).toMatchObject({ bundle: "3000-aaaaaaaa" });
      } finally {
        release.stop();
      }
    });

  test("another running copy of the app does the updating: this one neither downloads nor installs", async () => {
    const release = serveRelease(releaseRoot());
    const owner = { pid: process.ppid, boot: Math.round(Date.now() / 1000 - uptime()) };
    try {
      const { quit, state, app, stateDir } = await harness({
        url: release.url,
        publicKey: release.publicKey,
        automatic: true,
        state: (app) => {
          const dir = join(dirname(dirname(app)), "local", "akan-native-updates");
          mkdirSync(dir, { recursive: true });
          writeFileSync(join(dir, "automatic.json"), JSON.stringify(owner));
          return pendingOf(app, 3000);
        },
      });
      await Bun.sleep(100);
      await quit();
      expect(release.requests()).toBe(0);
      expect(markerOf(app)).toBe("installed");
      expect(state().pending).toMatchObject({ bundle: "3000-aaaaaaaa" });
      expect(JSON.parse(readFileSync(join(stateDir, "automatic.json"), "utf8"))).toEqual(owner);
    } finally {
      release.stop();
    }
  });

  test("Windows hands the helper the moves at quit and has it start nothing", async () => {
    const { quit, relaunches, state, app } = await harness({
      platform: "win32",
      signatureTool: unsignedWindows,
      automatic: true,
      autoCheckDelay: 60_000,
      state: (app) => pendingOf(app, BUILD + 100),
    });
    await quit();
    const staged = join(`${app}.update-${BUILD + 100}-aaaaaaaa`, "Sample");
    expect(relaunches).toMatchObject([
      {
        moves: [
          [app, `${app}.previous`],
          [staged, app],
        ],
        recover: { name: `akan-native-update ${APP_ID}` },
        start: false,
      },
    ]);
    expect(state()).toMatchObject({ trial: { from: BUILD, staged } });
  });

  test("a quit installs nothing from a download whose signer no longer passes, and drops it", async () => {
    const { quit, relaunches, state, app } = await harness({
      platform: "win32",
      signatureTool: async () => ({ code: 0, output: "akan-signer: other\r\n" }),
      automatic: true,
      autoCheckDelay: 60_000,
      state: (app) => pendingOf(app, BUILD + 100),
    });
    await quit();
    expect(relaunches).toEqual([]);
    expect(state().pending).toBeUndefined();
    expect(state().failed).toEqual([]);
    expect(existsSync(`${app}.update-${BUILD + 100}-aaaaaaaa`)).toBe(false);
  });

  test("the install at quit runs no signature check: it takes the one the start made", async () => {
    let calls = 0;
    const { quit, quits, relaunches, app } = await harness({
      platform: "win32",
      signatureTool: (async () => {
        calls++;
        return calls > 1 ? new Promise<never>(() => {}) : { code: 0, output: "akan-signer: unsigned\r\n" };
      }) satisfies DesktopUpdatesOptions["signatureTool"],
      automatic: true,
      autoCheckDelay: 60_000,
      state: (app) => pendingOf(app, BUILD + 100),
    });
    await until(() => calls === 1);
    await quit();
    expect(calls).toBe(1);
    expect(quits).toEqual([0]);
    expect(relaunches[0]?.moves).toEqual([
      [app, `${app}.previous`],
      [join(`${app}.update-${BUILD + 100}-aaaaaaaa`, "Sample"), app],
    ]);
  });

  test("a quit the user asks for checks the download again before the quit hooks, and drops one that no longer passes", async () => {
    let answer = "unsigned";
    let calls = 0;
    const { requestQuit, quits, relaunches, state, app } = await harness({
      platform: "win32",
      signatureTool: (async () => {
        calls++;
        if (calls > 1) await Bun.sleep(150);
        return { code: 0, output: `akan-signer: ${answer}\r\n` };
      }) satisfies DesktopUpdatesOptions["signatureTool"],
      automatic: true,
      autoCheckDelay: 60_000,
      quitHookTimeout: 50,
      state: (app) => pendingOf(app, BUILD + 100),
    });
    await until(() => calls === 1);
    answer = "other";
    expect(await requestQuit()).toBe(true);
    await until(() => quits.length > 0);
    expect(calls).toBe(2);
    expect(relaunches).toEqual([]);
    expect(state().pending).toBeUndefined();
    expect(existsSync(`${app}.update-${BUILD + 100}-aaaaaaaa`)).toBe(false);
  });

  test("a check still running at quit installs nothing, and the download stays", async () => {
    const warned = spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { quit, quits, relaunches, state } = await harness({
        platform: "win32",
        signatureTool: async () => new Promise<never>(() => {}),
        automatic: true,
        autoCheckDelay: 60_000,
        state: (app) => pendingOf(app, BUILD + 100),
      });
      await quit();
      expect(quits).toEqual([0]);
      expect(relaunches).toEqual([]);
      expect(state().pending).toMatchObject({ bundle: `${BUILD + 100}-aaaaaaaa` });
      expect(warned.mock.calls.flat().join(" ")).toContain("the download's check did not finish");
    } finally {
      warned.mockRestore();
    }
  });

  test("a Windows helper that cannot take the moves leaves the download as it was, for apply() and quit alike", async () => {
    const { call, quit, state } = await harness({
      platform: "win32",
      signatureTool: unsignedWindows,
      automatic: true,
      autoCheckDelay: 60_000,
      relaunchRefuses: true,
      state: (app) => pendingOf(app, BUILD + 100),
    });
    expect(await call("apply")).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
    expect(state().trial).toBeUndefined();
    await quit();
    expect(state().trial).toBeUndefined();
    expect(state().pending).toMatchObject({ bundle: `${BUILD + 100}-aaaaaaaa` });
  });
});

describe("desktop updates: the signer of a release", () => {
  interface PowerShellRun {
    cmd: string[];
    env: Record<string, string>;
  }
  /** PowerShell running the plugin's script: what it printed and its exit code. */
  const powershell = (answer: { code: number; output: string }, asked: PowerShellRun[] = []) =>
    (async (cmd, env) => {
      if (!cmd.includes("-EncodedCommand") || !env) return { code: 1, output: "" };
      asked.push({ cmd, env });
      return answer;
    }) satisfies DesktopUpdatesOptions["signatureTool"];
  const verdict = (word: string) => ({ code: 0, output: `akan-signer: ${word}\r\n` });

  /** The head of an x64 or arm64 executable (PE32+), with an Authenticode signature in its certificate table or not. */
  const peImage = (signed: boolean) => {
    const image = Buffer.alloc(1024);
    const optional = 0x80 + 24;
    image.write("MZ");
    image.writeUInt32LE(0x80, 0x3c);
    image.write("PE\0\0", 0x80);
    image.writeUInt16LE(0x20b, optional);
    image.writeUInt32LE(16, optional + 108);
    if (signed) {
      image.writeUInt32LE(0x400, optional + 112 + 32);
      image.writeUInt32LE(0x2000, optional + 112 + 36);
    }
    return image;
  };

  const stops: (() => void)[] = [];
  afterEach(() => {
    for (const stop of stops.splice(0)) stop();
  });
  const download = async (
    signatureTool: DesktopUpdatesOptions["signatureTool"],
    options: ReleaseOptions = {},
    installedExe?: Uint8Array,
  ) => {
    const root = mkdtempSync(join(tmpdir(), "akan-native-updates-release-"));
    roots.push(root);
    const release = serveRelease(root, options);
    stops.push(release.stop);
    const platform = options.mac ? "darwin" : "win32";
    const updates = await harness({ url: release.url, publicKey: release.publicKey, platform, signatureTool });
    if (installedExe) writeFileSync(join(updates.app, EXE), installedExe);
    return { ...updates, result: await updates.call("download") };
  };

  test("a Windows app refuses a release PowerShell finds signed by another signer, and keeps it refused", async () => {
    const asked: PowerShellRun[] = [];
    const { result, state, call, install, app } = await download(powershell(verdict("other"), asked));
    expect(result).toMatchObject({ ok: false, error: { code: "NOT_ALLOWED" } });
    expect(result.error?.message).toContain("not Authenticode-signed by the signer of this app");
    expect(asked[0]?.env).toMatchObject({
      AKAN_NATIVE_INSTALLED_EXE: join(app, EXE),
      AKAN_NATIVE_RELEASE_EXE: join(`${app}.update-2000-abcdef12`, "Sample", EXE),
    });
    expect(state().failed).toEqual(["2000-abcdef12"]);
    expect(state().pending).toBeUndefined();
    expect(readdirSync(install)).toEqual(["Renamed App"]);
    expect(await call("check")).toMatchObject({ ok: true, result: { available: false, bundle: "2000-abcdef12" } });
  });

  for (const word of ["same", "unsigned"])
    test(`a Windows app takes a release on PowerShell's verdict "${word}"`, async () => {
      const { result, state } = await download(powershell(verdict(word)));
      expect(result).toMatchObject({ ok: true, result: { bundle: "2000-abcdef12" } });
      expect(state().pending).toMatchObject({ bundle: "2000-abcdef12" });
    });

  test("with updates.windowsSigners, only PowerShell's pinned verdict takes a release, and no verdict refuses it", async () => {
    const pins = ["AB".repeat(20), "CD".repeat(20)];
    const pinned = async (answer: { code: number; output: string }, asked: PowerShellRun[] = []) => {
      const root = mkdtempSync(join(tmpdir(), "akan-native-updates-release-"));
      roots.push(root);
      const release = serveRelease(root);
      stops.push(release.stop);
      const updates = await harness({
        url: release.url,
        publicKey: release.publicKey,
        platform: "win32",
        signatureTool: powershell(answer, asked),
        windowsSigners: pins,
      });
      writeFileSync(join(updates.app, EXE), peImage(false));
      return { ...updates, result: await updates.call("download") };
    };
    const asked: PowerShellRun[] = [];
    expect((await pinned(verdict("same"), asked)).result).toMatchObject({ ok: true });
    expect(asked[0]?.env.AKAN_NATIVE_SIGNERS).toBe(pins.join(","));
    for (const answer of [verdict("other"), verdict("unsigned"), { code: -1, output: "EPERM" }]) {
      const { result } = await pinned(answer);
      expect(result).toMatchObject({ ok: false, error: { code: "NOT_ALLOWED" } });
      expect(result.error?.message).toContain("updates.windowsSigners");
    }
  });

  test("PowerShell gets a script Constrained Language Mode runs: no .NET type, method call or base64", async () => {
    const asked: PowerShellRun[] = [];
    await download(powershell(verdict("same"), asked));
    const script = Buffer.from(asked[0]?.cmd.at(-1) ?? "", "base64").toString("utf16le");
    expect(script).toContain("Get-AuthenticodeSignature");
    expect(script).toContain("$env:AKAN_NATIVE_SIGNERS");
    expect(script).not.toMatch(/\[[\w.]+\]|::|\.\w+\(|Add-Type|New-Object/);
  });

  test("a download is checked again before apply or a quit installs it, and dropped when it no longer passes", async () => {
    let answer = verdict("same");
    const asked: PowerShellRun[] = [];
    const tool = (async (cmd, env) => {
      if (!cmd.includes("-EncodedCommand") || !env) return { code: 1, output: "" };
      asked.push({ cmd, env });
      return answer;
    }) satisfies DesktopUpdatesOptions["signatureTool"];
    const { result, state, call, app } = await download(tool);
    expect(result).toMatchObject({ ok: true });
    const staged = (state().pending as { staged: string }).staged;
    answer = verdict("other");
    const applied = await call("apply");
    expect(applied).toMatchObject({ ok: false, error: { code: "NOT_ALLOWED" } });
    expect(applied.error?.message).toContain("changed since it was checked");
    expect(asked).toHaveLength(2);
    expect(state().pending).toBeUndefined();
    expect(state().failed).toEqual([]);
    expect(existsSync(staged)).toBe(false);
    expect(existsSync(app)).toBe(true);
  });

  for (const [what, answer] of [
    ["is blocked by policy", { code: -1, output: "EPERM: operation not permitted, posix_spawn 'powershell.exe'" }],
    [
      "runs in Constrained Language Mode",
      {
        code: 1,
        output: "Cannot invoke method. Method invocation is supported only on core types in this language mode.\r\n",
      },
    ],
    ["prints a verdict but fails", { code: 1, output: "akan-signer: same\r\n" }],
  ] as const)
    test(`when PowerShell ${what}, a signed Windows app refuses the release and an unsigned one takes it`, async () => {
      for (const [installedExe, taken] of [
        [peImage(true), false],
        [new Uint8Array(), false],
        [peImage(false), true],
      ] as const) {
        const { result, state } = await download(powershell(answer), {}, installedExe);
        expect(result).toMatchObject(taken ? { ok: true } : { ok: false, error: { code: "NOT_ALLOWED" } });
        if (!taken) expect(result.error?.message).toContain("PowerShell could not check");
        expect(state().failed).toEqual(taken ? [] : ["2000-abcdef12"]);
      }
    });

  /** codesign as it answers for the installed app ("Renamed App") and the release, each signed by `teams` or ad hoc. */
  const codesign = (teams: { own: string | null; release: string | null }, asked: string[][] = []) =>
    (async (cmd) => {
      asked.push(cmd);
      const target = cmd.at(-1) ?? "";
      const team = target.endsWith("Renamed App") ? teams.own : teams.release;
      if (cmd.includes("--display"))
        return { code: 0, output: `Executable=${target}\nTeamIdentifier=${team ?? "not set"}\n` };
      const required = /subject\.OU\] = "(\w+)"/.exec(cmd.find((arg) => arg.startsWith("-R=")) ?? "")?.[1];
      return required === undefined || required === team
        ? { code: 0, output: "" }
        : { code: 3, output: "test-requirement: code failed to satisfy specified code requirement(s)" };
    }) satisfies DesktopUpdatesOptions["signatureTool"];

  //? The bundle id of a macOS release is read with /usr/bin/plutil, which only a Mac has.
  test("a macOS app signed by a team refuses a release signed ad hoc", async () => {
    if (process.platform !== "darwin") return;
    const asked: string[][] = [];
    const { result, state } = await download(codesign({ own: "ABCDE12345", release: null }, asked), { mac: true });
    expect(result).toMatchObject({ ok: false, error: { code: "NOT_ALLOWED" } });
    expect(result.error?.message).toContain("team ABCDE12345");
    expect(asked.find((cmd) => cmd.some((arg) => arg.startsWith("-R=")))).toEqual([
      "/usr/bin/codesign",
      "--verify",
      '-R=anchor apple generic and certificate leaf[subject.OU] = "ABCDE12345"',
      expect.stringMatching(/Sample\.app$/),
    ]);
    expect(state().failed).toEqual(["2000-abcdef12"]);
    expect(state().pending).toBeUndefined();
  });

  test("a macOS app takes a release of its own team, and an app signed ad hoc takes any", async () => {
    if (process.platform !== "darwin") return;
    for (const teams of [
      { own: "ABCDE12345", release: "ABCDE12345" },
      { own: null, release: null },
    ]) {
      const { result, state } = await download(codesign(teams), { mac: true });
      expect(result).toMatchObject({ ok: true, result: { bundle: "2000-abcdef12" } });
      expect(state().pending).toMatchObject({ bundle: "2000-abcdef12" });
    }
  });

  test("a macOS download holds off App Nap until it ends, taken or refused, and goes on without the hold", async () => {
    if (process.platform !== "darwin") return;
    for (const [teams, taken, holds] of [
      [{ own: null, release: null }, true, true],
      [{ own: "ABCDE12345", release: null }, false, true],
      [{ own: null, release: null }, true, false],
    ] as const) {
      const root = mkdtempSync(join(tmpdir(), "akan-native-updates-release-"));
      roots.push(root);
      const release = serveRelease(root, { mac: true });
      stops.push(release.stop);
      const ops: { op: string; args?: Record<string, unknown>; archives: number }[] = [];
      const { call } = await harness({
        url: release.url,
        publicKey: release.publicKey,
        platform: "darwin",
        signatureTool: codesign(teams),
        shell: async (op, args) => {
          ops.push({ op, args, archives: release.archiveRequests() });
          if (!holds) throw new Error(`${op} is not available`);
          return op === "activity.begin" ? { id: 7 } : null;
        },
      });
      const result = await call("download");
      expect(result).toMatchObject(taken ? { ok: true } : { ok: false, error: { code: "NOT_ALLOWED" } });
      expect(ops).toEqual([
        { op: "activity.begin", args: expect.objectContaining({ reason: "Downloading an update" }), archives: 0 },
        ...(holds ? [{ op: "activity.end", args: expect.objectContaining({ id: 7 }), archives: 1 }] : []),
      ]);
    }
  });

  test("a Windows or Linux download asks the shell for nothing", async () => {
    const root = mkdtempSync(join(tmpdir(), "akan-native-updates-release-"));
    roots.push(root);
    const release = serveRelease(root);
    stops.push(release.stop);
    const ops: string[] = [];
    const { call } = await harness({
      url: release.url,
      publicKey: release.publicKey,
      shell: async (op) => void ops.push(op),
    });
    expect(await call("download")).toMatchObject({ ok: true });
    expect(ops).toEqual([]);
  });
});

describe("desktop updates: the macOS a release opens on", () => {
  const onMac = async (macosVersion: string, options: ReleaseOptions) => {
    const root = mkdtempSync(join(tmpdir(), "akan-native-updates-macos-"));
    roots.push(root);
    const release = serveRelease(root, options);
    const mac = await harness({
      url: release.url,
      publicKey: release.publicKey,
      platform: "darwin",
      macosVersion,
      signatureTool: async () => ({ code: 0, output: "TeamIdentifier=not set\n" }),
    });
    return { ...mac, release };
  };

  test("an earlier Mac is offered nothing, and the release is there once macOS is updated", async () => {
    const { call, state, install, release } = await onMac("15.8.5", { minimumOs: "26.0" });
    try {
      expect(await call("check")).toMatchObject({ ok: true, result: { available: false, downloadSize: null } });
      const refused = await call("download");
      expect(refused).toMatchObject({ ok: false, error: { code: "NOT_ALLOWED" } });
      expect(refused.error?.message).toContain("opens on macOS 26.0 and later, and this Mac has 15.8.5");
      expect(release.archiveRequests()).toBe(0);
      expect(state().failed ?? []).toEqual([]);
      expect(readdirSync(install)).toEqual(["Renamed App"]);
    } finally {
      release.stop();
    }
  });

  test("a Mac at the version or past it is offered the release, as is one whose manifest names none", async () => {
    for (const [macosVersion, minimumOs] of [
      ["15.4", "15.4"],
      ["15.10", "15.4"],
      ["26.0", "15.4"],
      ["15.4.1", undefined],
    ] as const) {
      const { call, release } = await onMac(macosVersion, { minimumOs });
      expect(await call("check")).toMatchObject({ ok: true, result: { available: true } });
      release.stop();
    }
  });

  test("a release whose manifest names none is refused by the app it unpacks to, and the installed app stays", async () => {
    if (process.platform !== "darwin") return;
    const { call, state, install, release } = await onMac("15.8.5", { mac: true, opensOn: "26.0" });
    try {
      expect(await call("download")).toMatchObject({ ok: false, error: { code: "NOT_ALLOWED" } });
      expect(state()).toMatchObject({ failed: ["2000-abcdef12"] });
      expect(state().pending).toBeUndefined();
      expect(readdirSync(install)).toEqual(["Renamed App"]);
    } finally {
      release.stop();
    }
  });

  test("a manifest whose version is not text is refused", async () => {
    const { call, release } = await onMac("15.4", { minimumOs: 26 as unknown as string });
    expect(await call("check")).toMatchObject({ ok: false, error: { message: "invalid release manifest" } });
    release.stop();
  });
});

describe("desktop updates: protocol v2", () => {
  const feed = (options: ReleaseOptions) => {
    const root = mkdtempSync(join(tmpdir(), "akan-native-updates-v2-"));
    roots.push(root);
    return serveRelease(root, options);
  };
  const refused = (message: string) => ({
    ok: false,
    error: { code: "INTERNAL", message: expect.stringContaining(message) },
  });

  test("a release any key of the ring signs is taken with its signer, and the v1 pair is never read", async () => {
    const [online, spare] = [newKey(), newKey()];
    const release = feed({ signer: spare });
    try {
      const { call, state } = await harness({ url: release.url, publicKeys: [rawKey(online), rawKey(spare)] });
      expect(await call("check")).toMatchObject({ ok: true, result: { available: true, bundle: "2000-abcdef12" } });
      expect(await call("download")).toMatchObject({ ok: true, result: { bundle: "2000-abcdef12" } });
      expect(state().pending).toMatchObject({ bundle: "2000-abcdef12", keyId: keyIdOf(rawKey(spare)) });
      release.publish({});
      expect(await call("check")).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    } finally {
      release.stop();
    }
  });

  test("a manifest past its signed expiresAt is refused, and one without it or before it is taken", async () => {
    const key = newKey();
    const now = Math.floor(Date.now() / 1000);
    const release = feed({ signer: key, expiresAt: now + 3600 });
    try {
      const { call } = await harness({ url: release.url, publicKeys: [rawKey(key)] });
      expect(await call("check")).toMatchObject({ ok: true, result: { available: true } });
      release.publish({ signer: key, expiresAt: now - 1 });
      expect(await call("check")).toMatchObject(refused("expired"));
      release.publish({ signer: key, expiresAt: "soon" });
      expect(await call("check")).toMatchObject(refused("expiresAt"));
      release.publish({ signer: key });
      expect(await call("check")).toMatchObject({ ok: true, result: { available: true } });
    } finally {
      release.stop();
    }
  });

  test("a release of another target, or of none, is refused", async () => {
    const key = newKey();
    const release = feed({ signer: key, target: "pilot" });
    try {
      const pilot = await harness({ url: release.url, publicKeys: [rawKey(key)], target: "pilot" });
      expect(await pilot.call("check")).toMatchObject({ ok: true, result: { available: true } });
      const store = await harness({ url: release.url, publicKeys: [rawKey(key)], target: "store" });
      expect(await store.call("check")).toMatchObject(refused("another app, platform, CPU, channel or target"));
      const untargeted = await harness({ url: release.url, publicKeys: [rawKey(key)] });
      expect(await untargeted.call("check")).toMatchObject(refused("target"));
      release.publish({ signer: key });
      expect(await pilot.call("check")).toMatchObject(refused("target"));
    } finally {
      release.stop();
    }
  });

  test("a small-order key in the ring trusts nothing, whatever the runtime's verifier says of a forgery under it", async () => {
    const identity = Buffer.alloc(32);
    identity[0] = 1;
    const forged = Buffer.concat([identity, Buffer.alloc(32)]);
    const release = feed({
      envelope: (manifest) => ({
        manifest: Buffer.from(manifest).toString("base64"),
        keyId: keyIdOf(identity.toString("base64")),
        signature: forged.toString("base64"),
      }),
    });
    try {
      const { call } = await harness({ url: release.url, publicKeys: [identity.toString("base64"), rawKey(newKey())] });
      expect(await call("check")).toMatchObject(refused("not a key of updates.publicKeys"));
    } finally {
      release.stop();
    }
  });

  test("a stale release's revocation binds for good, and the revoked key's releases are refused from then on", async () => {
    const [online, spare] = [newKey(), newKey()];
    const ring = [rawKey(online), rawKey(spare)];
    const revoked = keyIdOf(rawKey(online));
    const release = feed({ signer: spare, sequence: BUILD - 100, bundle: "900-aaaaaaaa", revokeKeys: [revoked] });
    try {
      const { call, state } = await harness({ url: release.url, publicKeys: ring });
      expect(await call("check")).toMatchObject({ ok: true, result: { available: false } });
      expect(state().revokedKeys).toEqual([revoked]);
      release.publish({ signer: online, sequence: 3000, bundle: "3000-aaaaaaaa" });
      expect(await call("check")).toMatchObject(refused(`signed by ${revoked}, a key a release revoked`));
      expect(await call("reset")).toMatchObject({ ok: true });
      expect(state().revokedKeys).toEqual([revoked]);
    } finally {
      release.stop();
    }
  });

  test("a key may revoke only keys listed before it", async () => {
    const [online, spare] = [newKey(), newKey()];
    const release = feed({ signer: online, revokeKeys: [keyIdOf(rawKey(spare))] });
    try {
      const { call, state } = await harness({ url: release.url, publicKeys: [rawKey(online), rawKey(spare)] });
      expect(await call("check")).toMatchObject(refused(`key ${keyIdOf(rawKey(online))} may not revoke`));
      expect(state().revokedKeys).toBeUndefined();
    } finally {
      release.stop();
    }
  });

  test("a running release a revoked key signed sets no bar, and a download it signed goes with the key", async () => {
    const [online, spare] = [newKey(), newKey()];
    const leaked = keyIdOf(rawKey(online));
    const running = { bundle: "9000-bbbbbbbb", sequence: 9000, version: "9", tar: "0".repeat(64), build: BUILD };
    const release = feed({ signer: online, sequence: 9500, bundle: "9500-cccccccc" });
    try {
      const { call, state, app } = await harness({
        url: release.url,
        publicKeys: [rawKey(online), rawKey(spare)],
        state: () => ({ failed: [], current: { ...running, keyId: leaked } }),
      });
      expect(await call("download")).toMatchObject({ ok: true, result: { bundle: "9500-cccccccc" } });
      expect(state().pending).toMatchObject({ keyId: leaked });
      release.publish({ signer: spare, revokeKeys: [leaked], resetSequence: true });
      expect(await call("check")).toMatchObject({ ok: true, result: { available: true, sequence: 2000 } });
      expect(state().pending).toBeUndefined();
      expect(existsSync(`${app}.update-9500-cccccccc`)).toBe(false);
      expect(await call("download")).toMatchObject({ ok: true, result: { bundle: "2000-abcdef12" } });
      expect(await call("apply")).toMatchObject({ ok: true });
      expect(state().trial).toMatchObject({ bundle: "2000-abcdef12", keyId: keyIdOf(rawKey(spare)) });
    } finally {
      release.stop();
    }
  });
});

describe("desktop updates: what became of a release is reported (updates.report.url)", () => {
  const stops: (() => void)[] = [];
  afterEach(() => {
    for (const stop of stops.splice(0)) stop();
  });
  const receiver = () => {
    const bodies: UpdateReportBody[] = [];
    const host = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: async (request) => {
        bodies.push((await request.json()) as UpdateReportBody);
        return new Response(null, { status: 204 });
      },
    });
    stops.push(() => host.stop(true));
    const events = () => bodies.flatMap((body) => body.events.map((e) => [e.event, e.bundle, e.reason]));
    return {
      url: `http://127.0.0.1:${host.port}/r/`,
      bodies,
      events,
      reported: (n: number) => until(() => events().length >= n),
    };
  };
  const feed = (options: ReleaseOptions = {}) => {
    const root = mkdtempSync(join(tmpdir(), "akan-native-updates-reported-"));
    roots.push(root);
    const release = serveRelease(root, options);
    stops.push(release.stop);
    return release;
  };

  test("downloaded, then applied at the trial's first launch, then confirmed, each once and by one install", async () => {
    const key = newKey();
    const release = feed({ signer: key });
    const reports = receiver();
    const options = { url: release.url, publicKeys: [rawKey(key)], reportUrl: reports.url };
    const first = await harness(options);
    expect(await first.call("download")).toMatchObject({ ok: true });
    expect(await first.call("download")).toMatchObject({ ok: true });
    expect(await first.call("apply")).toMatchObject({ ok: true });
    await until(() => first.quits.length > 0);
    await reports.reported(1);
    expect(reports.events()).toEqual([["downloaded", "2000-abcdef12", null]]);

    const trial = await harness({ ...options, root: first.root, embeddedSequence: 1999, readyTimeout: 5000 });
    await reports.reported(2);
    trial.fire("pageLoad", { event: "finished" });
    expect(await trial.call("notifyReady")).toMatchObject({ ok: true });
    await reports.reported(3);
    expect(reports.events()).toEqual([
      ["downloaded", "2000-abcdef12", null],
      ["applied", "2000-abcdef12", null],
      ["confirmed", "2000-abcdef12", null],
    ]);
    const [body] = reports.bodies as [UpdateReportBody];
    expect(body).toMatchObject({
      app: APP_ID,
      platform: "linux",
      channel: "main",
      appVersion: "1.0.0",
      arch: process.arch,
      events: [{ id: 0, sequence: 2000, keyId: keyIdOf(rawKey(key)) }],
    });
    expect(body.installId).toMatch(/^[0-9a-f]{32}$/);
    expect(new Set(reports.bodies.map((b) => b.installId)).size).toBe(1);
    expect(reports.bodies.flatMap((b) => b.events.map((e) => e.id))).toEqual([0, 1, 2]);
  });

  test("a trial put back says why: no notifyReady() in time, started three times without it, or its server not up", async () => {
    const timeout = receiver();
    const late = await harness({ state: onTrial, readyTimeout: 20, reportUrl: timeout.url });
    late.fire("pageLoad", { event: "finished" });
    await until(() => late.quits.length > 0);
    await timeout.reported(2);
    expect(timeout.events()).toEqual([
      ["applied", "2000-aaaaaaaa", null],
      ["rolledBack", "2000-aaaaaaaa", "timeout"],
    ]);

    const relaunch = receiver();
    const again = await harness({
      state: (app) => ({ ...onTrial(app), trial: { ...onTrial(app).trial, attempts: 3 } }),
      reportUrl: relaunch.url,
    });
    await until(() => again.relaunches.length > 0);
    await relaunch.reported(1);
    expect(relaunch.events()).toEqual([["rolledBack", "2000-aaaaaaaa", "relaunch"]]);

    const down = receiver();
    const server = fakeServer();
    const carried = await harness({ server: server.status, state: onTrial, readyTimeout: 5000, reportUrl: down.url });
    server.setState("gaveUp");
    await until(() => carried.quits.length > 0);
    await down.reported(2);
    expect(down.events()).toEqual([
      ["applied", "2000-aaaaaaaa", null],
      ["rolledBack", "2000-aaaaaaaa", "server"],
    ]);
  });

  test("a release refused before its download is a failure under signature, manifest or server, told once", async () => {
    const [key, stranger] = [newKey(), newKey()];
    const reports = receiver();
    const release = feed({ signer: stranger });
    const { call } = await harness({ url: release.url, publicKeys: [rawKey(key)], reportUrl: reports.url });
    expect(await call("check")).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
    expect(await call("check")).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
    release.publish({ signer: key, target: "pilot", bundle: "2001-abcdef12", sequence: 2001 });
    expect(await call("download")).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
    release.publish({ signer: key, server: true, bundle: "2002-abcdef12", sequence: 2002 });
    expect(await call("check")).toMatchObject({ ok: true, result: { available: false } });
    expect(await call("download")).toMatchObject({ ok: false, error: { code: "NOT_ALLOWED" } });
    await reports.reported(3);
    expect(reports.events()).toEqual([
      ["failed", "2000-abcdef12", "signature"],
      ["failed", "2001-abcdef12", "manifest"],
      ["failed", "2002-abcdef12", "server"],
    ]);
    expect(reports.bodies[0]?.events[0]).toMatchObject({ sequence: 2000, keyId: keyIdOf(rawKey(stranger)) });
  });

  test("a download that fails says where: the archive missing, its bytes changed, or another signer's app", async () => {
    const nothing = receiver();
    const empty = feed();
    const unpublished = await harness({
      url: `${empty.url}/moved`,
      publicKey: empty.publicKey,
      reportUrl: nothing.url,
    });
    expect(await unpublished.call("download")).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });

    const key = newKey();
    const release = feed({ signer: key });
    /** The release's feed with another answer for its archive. */
    const withArchive = (archive: () => Response) => {
      const host = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch: (request) => {
          const path = new URL(request.url).pathname;
          return path.endsWith(".tar.gz") ? archive() : fetch(`${release.url}${path}`);
        },
      });
      stops.push(() => host.stop(true));
      return `http://127.0.0.1:${host.port}`;
    };
    for (const [archive, code, reason] of [
      [() => new Response("", { status: 404 }), "NOT_FOUND", "download"],
      [() => new Response(Bun.gzipSync(Buffer.from("not the app"))), "INTERNAL", "verify"],
    ] as const) {
      const reports = receiver();
      const { call } = await harness({ url: withArchive(archive), publicKeys: [rawKey(key)], reportUrl: reports.url });
      expect(await call("download")).toMatchObject({ ok: false, error: { code } });
      await reports.reported(1);
      expect(reports.events()).toEqual([["failed", "2000-abcdef12", reason]]);
    }
    expect(nothing.events()).toEqual([]);

    const other = receiver();
    const signed = feed();
    const third = await harness({
      url: signed.url,
      publicKey: signed.publicKey,
      platform: "win32",
      signatureTool: async () => ({ code: 0, output: "akan-signer: other\r\n" }),
      reportUrl: other.url,
    });
    expect(await third.call("download")).toMatchObject({ ok: false, error: { code: "NOT_ALLOWED" } });
    await other.reported(1);
    expect(other.events()).toEqual([["failed", "2000-abcdef12", "signer"]]);
  });

  test("an app installed where this user cannot write reports no failure: its installer takes each release", async () => {
    if (process.platform === "win32" || process.getuid?.() === 0) return;
    const release = feed();
    const reports = receiver();
    const { call, install, stateDir } = await harness({
      url: release.url,
      publicKey: release.publicKey,
      reportUrl: reports.url,
    });
    chmodSync(install, 0o555);
    try {
      expect(await call("download")).toMatchObject({ ok: false, error: { code: "NOT_ALLOWED" } });
      expect(existsSync(join(stateDir, "report.json"))).toBe(false);
    } finally {
      chmodSync(install, 0o755);
    }
    expect(await call("download")).toMatchObject({ ok: true });
    await reports.reported(1);
    expect(reports.events()).toEqual([["downloaded", "2000-abcdef12", null]]);
  });

  test("an app built without updates.report.url keeps and posts nothing", async () => {
    const release = feed();
    const { call, stateDir } = await harness({ url: release.url, publicKey: release.publicKey });
    expect(await call("download")).toMatchObject({ ok: true });
    expect(existsSync(join(stateDir, "report.json"))).toBe(false);
  });
});
