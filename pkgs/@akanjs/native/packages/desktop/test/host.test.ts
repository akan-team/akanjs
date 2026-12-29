// The plugin host around a scripted native library: ffi.ts is replaced, the wake callback is real.
// Not on Windows: a cold start's deep link registers its scheme in the user's registry there.

import { CFunction, type Pointer } from "bun:ffi";
import { afterAll, describe, expect, jest, mock, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { until as untilTime } from "../../../../../akanjs/test/until.ts";
import { createDesktopShortcuts } from "../../../plugins/shortcuts/src/desktop.ts";
import { pendingStorePath } from "../src/notifications.ts";
import * as paths from "../src/paths.ts";
import type { DesktopPlugin, DesktopServerStatus } from "../src/plugin.ts";

const root = mkdtempSync(join(tmpdir(), "akan-native-host-"));
const resources = join(root, "resources");
mkdirSync(join(resources, "app"), { recursive: true });
writeFileSync(
  join(resources, "boot.json"),
  JSON.stringify({ app: { id: "dev.test.host", name: "Host Test", version: "1.0.0" } }),
);
const inbox = { id: "inbox", title: "Inbox", url: "/inbox" };
writeFileSync(
  join(resources, "shell.json"),
  JSON.stringify({ deepLinks: ["akantest"], shortcuts: [inbox], serverOrigins: ["https://acme.test"] }),
);
writeFileSync(join(resources, "server.json"), JSON.stringify({ env: {} }));

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const shellOps: Record<string, unknown>[] = [];
const frames: Uint8Array[] = [];
let wakePtr: Pointer | null = null;

const symbols = {
  akan_native_external_open_allowed: () => 1,
  akan_native_emit: () => {},
  akan_native_shell: (_id: bigint, json: Uint8Array) =>
    void shellOps.push(JSON.parse(decoder.decode(json.subarray(0, -1))) as Record<string, unknown>),
  akan_native_set_wake: (ptr: Pointer | null) => {
    wakePtr = ptr;
  },
  akan_native_poll: (buffer: Uint8Array, length: number) => {
    const frame = frames.shift();
    if (!frame) return 0;
    if (frame.length > length) {
      frames.unshift(frame);
      return frame.length;
    }
    buffer.set(frame);
    return frame.length;
  },
  akan_native_respond: () => {},
  akan_native_quit: () => {},
  akan_native_quit_cancel: () => {},
  akan_native_register_file: () => {},
  akan_native_unregister_file: () => 0,
};

mock.module("../src/ffi.ts", () => ({
  cstr: (text: string) => encoder.encode(`${text}\0`),
  FRAME_IPC: 1,
  FRAME_EVENT: 2,
  FRAME_HEADER: 13,
  resolvePaths: () => ({ lib: "", resources, appDir: join(resources, "app") }),
  openNative: () => ({ symbols }),
}));

//? Bun reads the home folder once, as it starts: a server the host starts would keep its data in the real one.
const dataDir = join(root, "server data");
const appData = join(root, "app data");
mock.module("../src/paths.ts", () => ({ ...paths, appDataDir: () => appData, serverDataDir: () => dataDir }));

const posted: Record<string, unknown>[] = [];
(globalThis as unknown as { postMessage: (message: Record<string, unknown>) => void }).postMessage = (message) =>
  void posted.push(message);

const eventFrame = (event: Record<string, unknown>) => {
  const body = encoder.encode(JSON.stringify(event));
  const frame = new Uint8Array(13 + body.length);
  frame[0] = 2;
  frame.set(body, 13);
  return frame;
};

const until = (check: () => boolean) => untilTime(check, 10_000, 10);

const home = { HOME: process.env.HOME, XDG_DATA_HOME: process.env.XDG_DATA_HOME };
afterAll(() => {
  for (const [key, value] of Object.entries(home)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(root, { recursive: true, force: true });
});

describe("a link or a file the app is opened with", () => {
  test("brings the window forward, once its first page is there", async () => {
    const { forwardWhenOpened } = await import("../src/host.ts");
    const { bringToFront } = await import("../src/plugin.ts");
    const ops: string[] = [];
    let shown = Promise.withResolvers<void>();
    const tell = forwardWhenOpened(async () => {
      await bringToFront(async (op) => void ops.push(op));
      shown.resolve();
    });
    tell({ type: "opened" });
    tell({ type: "pageLoad", event: "started" });
    await Bun.sleep(1);
    ops.push("the first page");
    tell({ type: "pageLoad", event: "finished" });
    await shown.promise;
    shown = Promise.withResolvers<void>();
    tell({ type: "opened" });
    await shown.promise;
    const front = ["window.show", "window.unminimize", "window.focus"];
    expect(ops).toEqual(["the first page", ...front, ...front]);
  });

  test("a clicked notification brings it forward on Windows, where the system does not", async () => {
    const { forwardWhenOpened } = await import("../src/host.ts");
    const fronts: string[] = [];
    for (const platform of ["win32", "darwin", "linux"] as const) {
      const tell = forwardWhenOpened(async () => void fronts.push(platform), platform);
      tell({ type: "pageLoad", event: "finished" });
      tell({ type: "notification", event: "received" });
      tell({ type: "notification", event: "action" });
      await Bun.sleep(1);
    }
    expect(fronts).toEqual(["win32"]);
  });
});

describe("shell calls", () => {
  test("an op an engine answers fails with TIMEOUT past its deadline, others wait, and a late answer is dropped", async () => {
    const { createShellCalls, SHELL_DEADLINES } = await import("../src/host.ts");
    expect(Object.keys(SHELL_DEADLINES).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual([
      "externalView.cdp",
      "externalView.evaluate",
      "keychain.delete",
      "keychain.get",
      "keychain.set",
    ]);
    const sent: { id: number; op: string }[] = [];
    const calls = createShellCalls((id, json) => void sent.push({ id, op: JSON.parse(json).op }), {
      "externalView.evaluate": 20,
    });
    const evaluate = calls.call("externalView.evaluate", { view: "board", script: "1" });
    const alert = calls.call("alert.show", { message: "Saved" });
    expect(await evaluate.then(null, (error: { code?: string }) => error.code)).toBe("TIMEOUT");
    calls.answer(1, true, "late", undefined);
    await Bun.sleep(30);
    calls.answer(2, true, "ok", undefined);
    expect(await alert).toBe("ok");
    expect(sent).toEqual([
      { id: 1, op: "externalView.evaluate" },
      { id: 2, op: "alert.show" },
    ]);
  });

  test("a keychain op the shell never runs fails with TIMEOUT once the shell's keyring prompt wait is over", async () => {
    const { createShellCalls, SHELL_DEADLINES } = await import("../src/host.ts");
    for (const op of ["keychain.get", "keychain.set", "keychain.delete"])
      expect(SHELL_DEADLINES[op]).toBeGreaterThan(300_000);
    jest.useFakeTimers();
    try {
      const calls = createShellCalls(() => {});
      const read = calls.call("keychain.get", { service: "dev.test.server-secrets", account: "data-key" });
      const code = read.then(null, (error: { code?: string }) => error.code);
      jest.advanceTimersByTime(SHELL_DEADLINES["keychain.get"] ?? 0);
      expect(await code).toBe("TIMEOUT");
    } finally {
      jest.useRealTimers();
    }
  });

  test("an answer within the deadline settles the call once, a refusal with its own code", async () => {
    const { createShellCalls } = await import("../src/host.ts");
    const calls = createShellCalls(() => {}, { "externalView.cdp": 20 });
    const shot = calls.call("externalView.cdp", { view: "board", method: "Page.captureScreenshot" });
    const gone = calls.call("externalView.cdp", { view: "gone", method: "Page.captureScreenshot" });
    calls.answer(1, true, '{"data":""}', undefined);
    calls.answer(2, false, undefined, "NOT_FOUND: no external view gone");
    expect(await shot).toBe('{"data":""}');
    expect(await gone.then(null, (error: { code?: string }) => error.code)).toBe("NOT_FOUND");
    await Bun.sleep(30);
  });
});

describe.skipIf(process.platform === "win32")("the plugin host", () => {
  test("a server alert raised before the shell runs waits for the shell's first frame, not for a deep link", async () => {
    // Linux: the cold start's deep link writes a desktop entry under the home folder.
    process.env.HOME = root;
    process.env.XDG_DATA_HOME = join(root, "share");
    const { startHost } = await import("../src/host.ts");
    const argv = process.argv;
    process.argv = [argv[0] ?? "bun", argv[1] ?? "test", "akantest://open/1"];
    try {
      startHost([]);
      await until(() => posted.length > 0);
    } finally {
      process.argv = argv;
    }
    expect(posted[0]).toMatchObject({ type: "ready", env: { PUBLIC_AKAN_SERVER_URL: "http://127.0.0.1:0" } });
    await Bun.sleep(50);
    expect(shellOps).toEqual([]);

    frames.push(eventFrame({ type: "window", event: "focused", value: true, window: 1 }));
    if (!wakePtr) throw new Error("the host set no wake callback");
    CFunction({ ptr: wakePtr, args: [], returns: "void" })();
    await until(() => shellOps.length > 0);
    expect(shellOps).toHaveLength(1);
    expect(shellOps[0]).toMatchObject({ op: "alert.show", tag: "akan-server", title: "Host Test" });
  });

  test("a start by a shortcut opens its page once, as a link would, and an unlisted one opens none", async () => {
    process.env.HOME = root;
    process.env.XDG_DATA_HOME = join(root, "share");
    const { startHost } = await import("../src/host.ts");
    const opened: unknown[] = [];
    const listener: DesktopPlugin = {
      id: "app",
      methods: {},
      setup: (ctx) => void ctx.onNativeEvent("opened", ({ urls }) => opened.push(urls)),
    };
    const argv = process.argv;
    for (const id of ["app:inbox", "app:/admin"]) {
      posted.length = 0;
      process.argv = [argv[0] ?? "bun", argv[1] ?? "test", `--akan-shortcut=${id}`];
      try {
        startHost([listener, createDesktopShortcuts("linux")]);
        await until(() => posted.length > 0);
      } finally {
        process.argv = argv;
      }
    }
    expect(opened).toEqual([["/inbox"], []]);
  });

  test("the reminders of a version with local-notifications are gone before push could restore them", async () => {
    const { startHost } = await import("../src/host.ts");
    mkdirSync(appData, { recursive: true });
    const store = pendingStorePath({ appDataDir: appData });
    const found: string[] = [];
    for (const id of ["push", "local-notifications"]) {
      writeFileSync(store, "[]");
      posted.length = 0;
      const setup: DesktopPlugin["setup"] = (ctx) =>
        void ctx.onNativeEvent("init", () => existsSync(store) && found.push(id));
      startHost([{ id, methods: {}, setup }]);
      await until(() => posted.length > 0);
      frames.push(eventFrame({ type: "init" }));
      if (!wakePtr) throw new Error("the host set no wake callback");
      CFunction({ ptr: wakePtr, args: [], returns: "void" })();
      await until(() => frames.length === 0);
    }
    expect(found).toEqual(["local-notifications"]);
  });

  test("a plugin finds the folder the app shares with its share sheet entry, and none in an app without one", async () => {
    const { startHost } = await import("../src/host.ts");
    const shell = join(resources, "shell.json");
    const plain = readFileSync(shell, "utf8");
    const found: (string | null)[] = [];
    const setup: DesktopPlugin["setup"] = (ctx) => void found.push(ctx.appGroupDir);
    for (const settings of [plain, JSON.stringify({ appGroup: "ABCDE12345.dev.test.host" })]) {
      writeFileSync(shell, settings);
      posted.length = 0;
      startHost([{ id: "incoming", methods: {}, setup }]);
      await until(() => posted.length > 0);
    }
    writeFileSync(shell, plain);
    expect(found).toEqual([null, paths.appGroupDir("ABCDE12345.dev.test.host")]);
  });

  test("the server migrates under the session a plugin's setup went on with, and a plugin can take that back", async () => {
    const { startHost } = await import("../src/host.ts");
    writeFileSync(
      join(resources, "server.json"),
      JSON.stringify({ entry: "main.js", env: { AKAN_MIGRATE_AT_START: "all" } }),
    );
    mkdirSync(join(resources, "server"));
    writeFileSync(join(resources, "server.bunfig.toml"), "");
    writeFileSync(
      join(resources, "server", "main.js"),
      `import { writeFileSync } from "node:fs";
const { AKAN_WORKSPACE_ROOT, AKAN_SHELL_SESSION, AKAN_MIGRATE_AT_START } = process.env;
const database = AKAN_WORKSPACE_ROOT + "/app.db";
writeFileSync(database, "newer " + AKAN_MIGRATE_AT_START);
writeFileSync(database + ".pre-migration", "older");
writeFileSync(
  AKAN_WORKSPACE_ROOT + "/migration.json",
  JSON.stringify({ session: AKAN_SHELL_SESSION, database, copy: database + ".pre-migration" }),
);
process.on("message", () => process.exit(0));
process.send({ type: "ready" });`,
    );
    posted.length = 0;
    let server: DesktopServerStatus | null = null;
    let atSetup: unknown;
    const setup: DesktopPlugin["setup"] = (ctx) => {
      server = ctx.server;
      atSetup = { url: ctx.server?.url, serverOrigins: ctx.serverOrigins };
      ctx.server?.resume("the trial's first start");
    };
    startHost([{ id: "updates", methods: {}, setup }]);
    await until(() => posted.length > 0);
    const status = server as DesktopServerStatus | null;
    expect([await status?.ready, status?.state]).toEqual([true, "up"]);
    expect(atSetup).toEqual({ url: null, serverOrigins: ["https://acme.test"] });
    expect(posted[0]).toMatchObject({ env: { PUBLIC_AKAN_SERVER_URL: status?.url } });
    const database = join(dataDir, "app.db");
    expect(readFileSync(database, "utf8")).toBe("newer all");
    expect(await status?.takeBack("the trial's first start")).toBe(true);
    expect(status?.state).toBe("stopped");
    expect([database, `${database}.pre-rollback`].map((file) => readFileSync(file, "utf8"))).toEqual([
      "older",
      "newer all",
    ]);
  });
});
