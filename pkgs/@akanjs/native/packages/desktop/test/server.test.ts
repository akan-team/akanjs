import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { grantFile } from "../src/grants.ts";
import { runtimeEnv } from "../src/main.ts";
import {
  BOOT_RESTART_DELAY,
  createDesktopServer,
  type DesktopServerOptions,
  jwtSecret,
  lastPort,
  MAX_FAILURES,
  pathWithFirst,
  readServerManifest,
  READY_TIMEOUT,
  restartDelay,
  serverArgv,
  serverEnv,
  type ServerProcess,
  type SpawnOptions,
} from "../src/server.ts";
import { OUTPUT_LOG_LIMIT } from "../src/serverOutputLog.ts";
import { serverPolicyOf, serverPolicyOfSetting } from "../src/serverPolicy.ts";

interface FakeChild extends ServerProcess {
  argv: string[];
  options: SpawnOptions;
  sent: unknown[];
  killed: string[];
  ready(): void;
  exit(code: number): void;
}

function fakeSpawn() {
  const children: FakeChild[] = [];
  const spawn = (argv: string[], options: SpawnOptions): ServerProcess => {
    let exit = (_code: number) => {};
    const exited = new Promise<number | null>((resolve) => (exit = resolve));
    const child: FakeChild = {
      argv,
      options,
      sent: [],
      killed: [],
      exited,
      send: (message) => void child.sent.push(message),
      kill: (signal) => {
        child.killed.push(signal ?? "SIGTERM");
        if (signal === "SIGKILL") setTimeout(() => exit(137), 0);
      },
      ready: () => options.onMessage({ type: "ready", pid: 1 }),
      exit,
    };
    children.push(child);
    return child;
  };
  return { children, spawn };
}

function setup(options: Partial<DesktopServerOptions> = {}) {
  const root = mkdtempSync(join(tmpdir(), "akan-native-server-"));
  const resources = join(root, "Resources");
  mkdirSync(join(resources, "server"), { recursive: true });
  const { children, spawn } = fakeSpawn();
  const gaveUp: string[] = [];
  const server = createDesktopServer({
    resources,
    dataDir: join(root, "data", "server"),
    manifest: { entry: "main.js", env: { AKAN_PUBLIC_APP_NAME: "demo", PORT: "1" } },
    execPath: "/Applications/Demo.app/Contents/MacOS/demo",
    env: { PATH: "/usr/bin", HOME: "/Users/me", AKAN_PUBLIC_ENV: "local", PORT: "8282" },
    spawn,
    freePort: async () => 52345,
    onGiveUp: (message) => void gaveUp.push(message),
    readyTimeout: 200,
    restartDelay: () => 5,
    stopGrace: 50,
    ...options,
  });
  return { root, resources, server, children, gaveUp };
}

const until = async (check: () => boolean) => {
  for (let turn = 0; !check(); turn++) {
    if (turn === 100) throw new Error(`still not so after ${turn} turns: ${check}`);
    await Bun.sleep(5);
  }
};

describe("the server a desktop app carries", () => {
  test("runs the entry on this executable as Bun, with Bun's working-folder files and installs off", () => {
    expect(serverArgv("/app/demo", "/app/Resources", "main.js")).toEqual([
      "/app/demo",
      "--no-env-file",
      "--no-install",
      "--use-system-ca",
      `--config=${join("/app/Resources", "server.bunfig.toml")}`,
      join("/app/Resources", "server", "main.js"),
    ]);
  });

  test("hands the page a loopback URL once the server says ready, and runs it in its own data folder", async () => {
    const { root, server, children } = setup();
    const started = server.start();
    await until(() => children.length === 1);
    children[0]?.ready();
    expect(await started).toEqual({ url: "http://127.0.0.1:52345", ready: true });
    expect(children[0]?.options.cwd).toBe(join(root, "data", "server"));
  });

  test("passes none of the shell's own variables, and the launcher's values win over server.json", async () => {
    const { root, server, children } = setup();
    const started = server.start();
    await until(() => children.length === 1);
    children[0]?.ready();
    await started;
    const data = join(root, "data", "server");
    const env = children[0]?.options.env ?? {};
    expect(env).toEqual({
      PATH: "/usr/bin",
      HOME: "/Users/me",
      AKAN_PUBLIC_APP_NAME: "demo",
      BUN_BE_BUN: "1",
      BUN_ENABLE_CRASH_REPORTING: "0",
      BUN_RUNTIME_TRANSPILER_CACHE_PATH: join(data, "runtime", "transpiler-cache"),
      PORT: "52345",
      AKAN_LISTEN_HOST: "127.0.0.1",
      AKAN_ALLOWED_HOSTS: "127.0.0.1:52345,localhost:52345",
      JWT_SECRET: readFileSync(join(data, "jwt.secret"), "utf8"),
      AKAN_SQLITE_DIR: join(data, "db"),
      AKAN_WORKSPACE_ROOT: data,
      AKAN_RUNTIME_DIR: join(data, "runtime"),
    });
  });

  test("tells the server which run of the app started it, the same one after a restart", async () => {
    const { server, children } = setup({ session: "this run" });
    void server.start();
    await until(() => children.length === 1);
    children[0]?.exit(1);
    await until(() => children.length === 2);
    expect(children.map(({ options }) => options.env?.AKAN_SHELL_SESSION)).toEqual(["this run", "this run"]);
  });

  test("hands the server the PATH the host runs with, where the app's own bin comes first (host.ts)", async () => {
    const bin = join("resources", "bin");
    const { server, children } = setup({ env: { PATH: `${bin}${delimiter}/usr/bin` } });
    const started = server.start();
    await until(() => children.length === 1);
    children[0]?.ready();
    await started;
    expect(children[0]?.options.env?.PATH).toBe(`${bin}${delimiter}/usr/bin`);
  });

  test("tells the server the path behind a grant the file picker gave, and nothing for any other", async () => {
    const { server, children } = setup();
    const started = server.start();
    await until(() => children.length === 1);
    children[0]?.ready();
    await started;
    const grant = grantFile("/Users/me/Movies/trip.mov", "read");
    children[0]?.options.onMessage({ type: "file.resolve", id: "a", grant });
    children[0]?.options.onMessage({ type: "file.resolve", id: "b", grant: "forged" });
    expect(children[0]?.sent).toEqual([
      { type: "file.resolved", id: "a", path: "/Users/me/Movies/trip.mov", mode: "read" },
      { type: "file.resolved", id: "b", error: "no file was granted under this id" },
    ]);
  });

  test("keeps the server's secrets in its store, and refuses a malformed request or one it has no store for", async () => {
    const kept = new Map<string, string>();
    const { server, children } = setup({
      secrets: {
        get: async (key) => kept.get(key) ?? null,
        set: async (key, value) => {
          if (key === "locked") throw new Error("the keyring stayed locked");
          kept.set(key, value);
        },
        remove: (key) => void kept.delete(key),
      },
    });
    const started = server.start();
    await until(() => children.length === 1);
    children[0]?.ready();
    await started;
    const ask = (message: Record<string, unknown>) =>
      children[0]?.options.onMessage({ type: "secret.request", ...message });
    ask({ id: "a", op: "set", key: "token", value: "s3cr3t" });
    await until(() => children[0]?.sent.length === 1);
    ask({ id: "b", op: "get", key: "token" });
    ask({ id: "c", op: "get", key: "missing" });
    ask({ id: "d", op: "set", key: "token" });
    ask({ id: "e", op: "list", key: "token" });
    ask({ id: "f", op: "get", key: "" });
    ask({ id: "g", op: "set", key: "locked", value: "v" });
    await until(() => children[0]?.sent.length === 7);
    ask({ id: "h", op: "remove", key: "token" });
    await until(() => children[0]?.sent.length === 8);
    expect(kept.size).toBe(0);
    //? Each request is answered when its store call settles, so a refused one can overtake an earlier read.
    const byId = (sent: unknown[] = []): unknown[] =>
      [...(sent as { id: string }[])].sort((a, b) => a.id.localeCompare(b.id));
    expect(byId(children[0]?.sent)).toEqual([
      { type: "secret.answer", id: "a" },
      { type: "secret.answer", id: "b", value: "s3cr3t" },
      { type: "secret.answer", id: "c", value: null },
      { type: "secret.answer", id: "d", error: "a secret's value must be a string" },
      { type: "secret.answer", id: "e", error: 'no secret operation "list"' },
      { type: "secret.answer", id: "f", error: "a secret's key must be a non-empty string" },
      { type: "secret.answer", id: "g", error: "the keyring stayed locked" },
      { type: "secret.answer", id: "h" },
    ]);

    const bare = setup();
    const bareStarted = bare.server.start();
    await until(() => bare.children.length === 1);
    bare.children[0]?.ready();
    await bareStarted;
    bare.children[0]?.options.onMessage({ type: "secret.request", id: "a", op: "get", key: "token" });
    await until(() => bare.children[0]?.sent.length === 1);
    expect(bare.children[0]?.sent).toEqual([
      { type: "secret.answer", id: "a", error: "this app keeps no secrets for its server" },
    ]);
  });

  test("keeps one owner-only JWT secret per installation, narrowing a kept file that others could read", () => {
    const dir = mkdtempSync(join(tmpdir(), "akan-native-secret-"));
    const secret = jwtSecret(dir);
    expect(secret.length).toBeGreaterThanOrEqual(43);
    expect(jwtSecret(dir)).toBe(secret);
    if (process.platform === "win32") return;
    expect(statSync(join(dir, "jwt.secret")).mode & 0o777).toBe(0o600);
    chmodSync(join(dir, "jwt.secret"), 0o644);
    expect(jwtSecret(dir)).toBe(secret);
    expect(statSync(join(dir, "jwt.secret")).mode & 0o777).toBe(0o600);
  });

  test("opens the window without the server after readyTimeout, and the server keeps starting", async () => {
    const { server, children } = setup({ readyTimeout: 20 });
    expect(await server.start()).toEqual({ url: "http://127.0.0.1:52345", ready: false });
    expect(children).toHaveLength(1);
    expect(children[0]?.killed).toEqual([]);
  });

  test("restarts a crashed server on the same port and env, and gives up after five crashes in a row", async () => {
    const { server, children, gaveUp } = setup();
    const started = server.start();
    await until(() => children.length === 1);
    children[0]?.ready();
    await started;
    for (let n = 1; n <= 5; n++) {
      children[n - 1]?.exit(1);
      await until(() => children.length === n + 1 || gaveUp.length > 0);
    }
    expect(children).toHaveLength(5);
    expect(new Set(children.map((child) => child.options.env.PORT))).toEqual(new Set(["52345"]));
    expect(gaveUp).toHaveLength(1);
    expect(gaveUp[0]).toContain("5 times in a row");
  });

  test("a run that stayed up for a minute was healthy, so its crash starts the count again", async () => {
    let clock = 0;
    const { server, children, gaveUp } = setup({ now: () => clock });
    const started = server.start();
    await until(() => children.length === 1);
    children[0]?.ready();
    await started;
    for (let n = 1; n <= 4; n++) {
      children[n - 1]?.exit(1);
      await until(() => children.length === n + 1);
    }
    children[4]?.ready();
    clock += 60_000;
    children[4]?.exit(1);
    await until(() => children.length === 6);
    expect(gaveUp).toEqual([]);
  });

  test("backs off 1 s, 2 s, 4 s … up to 30 s between restarts once it was ready, and restarts a booting one soon", () => {
    expect([1, 2, 3, 4, 5, 6, 9].map((n) => restartDelay(n))).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000]);
    expect(restartDelay(4, false)).toBe(BOOT_RESTART_DELAY);
    expect(BOOT_RESTART_DELAY * MAX_FAILURES).toBeLessThan(READY_TIMEOUT / 2);
  });

  test("a server that crashes while it boots gives up before the window stops waiting for it", async () => {
    const { server, children, gaveUp } = setup({ restartDelay: undefined, readyTimeout: READY_TIMEOUT });
    const at = performance.now();
    const started = server.start();
    for (let n = 1; n <= MAX_FAILURES; n++) {
      for (let i = 0; i < 200 && children.length < n; i++) await Bun.sleep(10);
      children[n - 1]?.exit(1);
    }
    expect(await started).toEqual({ url: "http://127.0.0.1:52345", ready: false });
    expect(performance.now() - at).toBeLessThan(READY_TIMEOUT / 2);
    expect(gaveUp).toHaveLength(1);
  });

  test("stop asks over IPC, then SIGKILL when the server outlasts the grace, and returns once it exited; no restart after it", async () => {
    const { server, children } = setup();
    const started = server.start();
    await until(() => children.length === 1);
    children[0]?.ready();
    await started;
    const child = children[0];
    if (!child) throw new Error("no child");
    child.kill = (signal) => void child.killed.push(signal ?? "SIGTERM");
    let stopped = false;
    const asked = Date.now();
    const stopping = server.stop().then(() => (stopped = true));
    await until(() => child.killed.length > 0);
    expect(child.sent).toEqual([{ type: "shutdown", signal: "SIGTERM", killAt: expect.any(Number) }]);
    const { killAt } = child.sent[0] as { killAt: number };
    expect(killAt).toBeGreaterThan(asked);
    expect(killAt).toBeLessThanOrEqual(Date.now() + 1);
    expect(child.killed).toEqual(["SIGKILL"]);
    await Bun.sleep(20);
    expect(stopped).toBe(false);
    child.exit(137);
    await stopping;
    await Bun.sleep(20);
    expect(children).toHaveLength(1);
  });

  test("stop does not signal a server that shut down in time", async () => {
    const { server, children } = setup();
    const started = server.start();
    await until(() => children.length === 1);
    children[0]?.ready();
    await started;
    const child = children[0];
    if (!child) throw new Error("no child");
    child.send = (message) => {
      child.sent.push(message);
      child.exit(0);
    };
    await server.stop();
    expect(child.killed).toEqual([]);
  });

  test("a PATH in server.json still has the app's own bin first, and a relaunch does not add it twice", async () => {
    const bin = join("resources", "bin");
    const { server, children } = setup({
      binDir: bin,
      manifest: { entry: "main.js", env: { PATH: "/opt/tools" } },
    });
    const started = server.start();
    await until(() => children.length === 1);
    children[0]?.ready();
    await started;
    expect(children[0]?.options.env.PATH).toBe(`${bin}${delimiter}/opt/tools`);
    expect(pathWithFirst(bin, `${bin}${delimiter}/usr/bin`)).toBe(`${bin}${delimiter}/usr/bin`);
    expect(pathWithFirst("C:\\App\\bin", "c:\\app\\BIN;C:\\Windows", "win32")).toBe("c:\\app\\BIN;C:\\Windows");
    expect(pathWithFirst(bin, undefined)).toBe(bin);
  });

  test("on Windows reads the system variables whatever the case of their names, PATH included", () => {
    const env = serverEnv(
      { entry: "main.js", env: {} },
      {
        port: 1,
        secret: "s",
        dataDir: "C:\\data",
        env: { Path: "C:\\WINDOWS\\system32;C:\\WINDOWS", windir: "C:\\WINDOWS", SystemRoot: "C:\\WINDOWS" },
        binDir: "C:\\App\\resources\\bin",
        platform: "win32",
      },
    );
    expect(env.PATH).toBe("C:\\App\\resources\\bin;C:\\WINDOWS\\system32;C:\\WINDOWS");
    expect(env.WINDIR).toBe("C:\\WINDOWS");
    expect(Object.keys(env).filter((key) => key.toUpperCase() === "PATH")).toEqual(["PATH"]);
  });

  test("passes the proxy, CA and desktop session variables, one of each name on Windows", () => {
    const env = {
      PATH: "/usr/bin",
      HTTPS_PROXY: "http://proxy:3128",
      https_proxy: "http://proxy:3128",
      NODE_EXTRA_CA_CERTS: "/ca.pem",
      SSL_CERT_FILE: "/certs.pem",
      NODE_USE_SYSTEM_CA: "1",
      NO_PROXY: "localhost",
      XAUTHORITY: "/run/user/1000/gdm/Xauthority",
      PULSE_COOKIE: "/home/me/.config/pulse/cookie",
      XDG_DATA_DIRS: "/usr/share",
    };
    const manifest = { entry: "main.js", env: {} };
    const posix = serverEnv(manifest, { port: 1, secret: "s", dataDir: "/d", env, platform: "linux" });
    expect(posix).toMatchObject({
      HTTPS_PROXY: "http://proxy:3128",
      https_proxy: "http://proxy:3128",
      NODE_EXTRA_CA_CERTS: "/ca.pem",
      SSL_CERT_FILE: "/certs.pem",
      NODE_USE_SYSTEM_CA: "1",
      NO_PROXY: "localhost",
      XAUTHORITY: "/run/user/1000/gdm/Xauthority",
      PULSE_COOKIE: "/home/me/.config/pulse/cookie",
      XDG_DATA_DIRS: "/usr/share",
    });
    const windows = serverEnv(manifest, { port: 1, secret: "s", dataDir: "/d", env, platform: "win32" });
    expect(Object.keys(windows).filter((key) => key.toUpperCase() === "HTTPS_PROXY")).toEqual(["HTTPS_PROXY"]);
    const own = serverEnv(
      { entry: "main.js", env: { Temp: "C:\\app-temp" } },
      { port: 1, secret: "s", dataDir: "/d", env: { TEMP: "C:\\Temp" }, platform: "win32" },
    );
    expect(Object.entries(own).filter(([key]) => key.toUpperCase() === "TEMP")).toEqual([["Temp", "C:\\app-temp"]]);
  });

  test("tries the last session's port first, and keeps the one it was ready on", async () => {
    const asked: (number | undefined)[] = [];
    const first = setup({
      freePort: async (preferred) => {
        asked.push(preferred);
        return 52345;
      },
    });
    const started = first.server.start();
    await until(() => first.children.length === 1);
    first.children[0]?.ready();
    await started;
    const dataDir = join(first.root, "data", "server");
    expect(lastPort(dataDir)).toBe(52345);
    const again = createDesktopServer({
      resources: first.resources,
      dataDir,
      manifest: { entry: "main.js", env: {} },
      spawn: fakeSpawn().spawn,
      freePort: async (preferred) => {
        asked.push(preferred);
        return preferred ?? 1;
      },
      readyTimeout: 20,
    });
    expect((await again.start()).url).toBe("http://127.0.0.1:52345");
    expect(asked).toEqual([undefined, 52345]);
  });

  test("a server that exits before its first ready starts again on its port if free, else a fresh one, until the page has its URL", async () => {
    const ports = [52345, 52346, 52347];
    const asked: (number | undefined)[] = [];
    const { server, children } = setup({
      freePort: async (preferred) => {
        asked.push(preferred);
        return ports.shift() ?? 1;
      },
      readyTimeout: 1000,
    });
    const started = server.start();
    await until(() => children.length === 1);
    children[0]?.exit(1);
    await until(() => children.length === 2);
    expect(asked).toEqual([undefined, 52345]);
    expect(children[1]?.options.env.PORT).toBe("52346");
    children[1]?.ready();
    expect(await started).toEqual({ url: "http://127.0.0.1:52346", ready: true });
    children[1]?.exit(1);
    await until(() => children.length === 3);
    expect(children[2]?.options.env.PORT).toBe("52346");
  });

  test("hands the URL at once when the server gave up, without waiting out readyTimeout", async () => {
    const { server, children, gaveUp } = setup({ readyTimeout: 60_000 });
    const started = server.start();
    for (let n = 1; n <= 5; n++) {
      await until(() => children.length === n);
      children[n - 1]?.exit(1);
    }
    const at = performance.now();
    expect(await started).toEqual({ url: "http://127.0.0.1:52345", ready: false });
    expect(performance.now() - at).toBeLessThan(1000);
    expect(gaveUp).toHaveLength(1);
    expect(await server.ready).toBe(false);
  });

  test("a server that cannot start still gets a loopback URL for the page, and the user hears why", async () => {
    const root = mkdtempSync(join(tmpdir(), "akan-native-server-"));
    writeFileSync(join(root, "not-a-folder"), "");
    const gaveUp: string[] = [];
    const server = createDesktopServer({
      resources: join(root, "Resources"),
      dataDir: join(root, "not-a-folder", "server"),
      manifest: { entry: "main.js", env: {} },
      spawn: fakeSpawn().spawn,
      freePort: async () => 52345,
      onGiveUp: (message) => void gaveUp.push(message),
    });
    expect(await server.start()).toEqual({ url: "http://127.0.0.1:52345", ready: false });
    expect(gaveUp[0]).toContain("cannot start");
  });

  test("a start that throws is one failure, not the end of the plugin host", async () => {
    let calls = 0;
    const { spawn, children } = fakeSpawn();
    const { server, gaveUp } = setup({
      spawn: (argv, options) => {
        if (++calls <= 2) throw new Error("posix_spawn: ENOENT");
        return spawn(argv, options);
      },
      readyTimeout: 1000,
    });
    const started = server.start();
    await until(() => children.length === 1);
    children[0]?.ready();
    expect(await started).toEqual({ url: "http://127.0.0.1:52345", ready: true });
    expect(gaveUp).toEqual([]);
  });

  test("a grant answer to a server that already exited is dropped", async () => {
    const { server, children } = setup();
    const started = server.start();
    await until(() => children.length === 1);
    children[0]?.ready();
    await started;
    const child = children[0];
    if (!child) throw new Error("no child");
    child.send = () => {
      throw new Error("Subprocess.send() cannot be used after the process has exited.");
    };
    expect(() => child.options.onMessage({ type: "file.resolve", id: "a", grant: "x" })).not.toThrow();
  });

  test("server.json names the entry and its env; an app without one carries no server", () => {
    const resources = mkdtempSync(join(tmpdir(), "akan-native-manifest-"));
    expect(readServerManifest(resources)).toBeNull();
    writeFileSync(join(resources, "server.json"), JSON.stringify({ entry: "main.js", env: { A: "1", B: 2 } }));
    expect(readServerManifest(resources)).toEqual({ entry: "main.js", env: { A: "1" } });
    writeFileSync(join(resources, "server.json"), JSON.stringify({ env: {} }));
    expect(() => readServerManifest(resources)).toThrow("entry");
    writeFileSync(
      join(resources, "server.json"),
      JSON.stringify({ entry: "main.js", env: {}, restart: "forever", watchdog: { intervalMs: 10_000, failures: 3 } }),
    );
    expect(readServerManifest(resources)).toEqual({
      entry: "main.js",
      env: {},
      restart: "forever",
      watchdog: { intervalMs: 10_000, failures: 3 },
    });
    writeFileSync(join(resources, "server.json"), JSON.stringify({ entry: "main.js", restart: 0, watchdog: {} }));
    expect(readServerManifest(resources)).toEqual({ entry: "main.js", env: {} });
  });

  test("one reading of restart and watchdog, which names what is wrong with each", () => {
    expect(serverPolicyOf({})).toEqual({ policy: {}, problems: [] });
    expect(serverPolicyOf({ restart: 3, watchdog: { intervalMs: 500, failures: 2 } })).toEqual({
      policy: { restart: 3, watchdog: { intervalMs: 500, failures: 2 } },
      problems: [],
    });
    expect(serverPolicyOf({ restart: 1.5, watchdog: null }).problems).toEqual([
      'restart must be "forever" or a count of crashes in a row from 1',
      "watchdog must be { intervalMs, failures }, both whole numbers from 1",
    ]);
    expect(serverPolicyOf({ restart: "always", watchdog: { intervalMs: 500 } }).policy).toEqual({});
  });

  test("a setting's watchdog: true or a part of one takes the defaults, anything else is named", () => {
    expect(serverPolicyOfSetting({})).toEqual({ policy: {}, problems: [] });
    expect(serverPolicyOfSetting({ watchdog: false })).toEqual({ policy: {}, problems: [] });
    expect(serverPolicyOfSetting({ restart: "forever", watchdog: true })).toEqual({
      policy: { restart: "forever", watchdog: { intervalMs: 10_000, failures: 3 } },
      problems: [],
    });
    expect(serverPolicyOfSetting({ watchdog: { failures: 5, intervalMs: undefined } }).policy).toEqual({
      watchdog: { intervalMs: 10_000, failures: 5 },
    });
    for (const watchdog of [{ intervalMs: -1 }, null, 5, [], { interval: 5_000 }])
      expect(serverPolicyOfSetting({ restart: 0, watchdog })).toEqual({
        policy: {},
        problems: [
          'restart must be "forever" or a count of crashes in a row from 1',
          "watchdog must be true or { intervalMs, failures }, whole numbers from 1",
        ],
      });
  });

  test("restart: forever never gives up, and paces a server that cannot boot instead of spinning", async () => {
    const delays: [number, boolean][] = [];
    const { server, children, gaveUp } = setup({
      manifest: { entry: "main.js", env: {}, restart: "forever" },
      restartDelay: (failures, paced) => {
        delays.push([failures, paced]);
        return 1;
      },
    });
    void server.start();
    for (let n = 1; n <= 8; n++) {
      await until(() => children.length === n);
      children[n - 1]?.exit(1);
    }
    await until(() => children.length === 9);
    expect(gaveUp).toEqual([]);
    expect(server.state).toBe("starting");
    expect(delays.map(([, paced]) => paced)).toEqual([false, false, false, false, true, true, true, true]);
    await server.stop();
  });

  test("restart: a count gives up after that many crashes in a row", async () => {
    const { server, children, gaveUp } = setup({ manifest: { entry: "main.js", env: {}, restart: 2 } });
    const started = server.start();
    await until(() => children.length === 1);
    children[0]?.ready();
    await started;
    children[0]?.exit(1);
    await until(() => children.length === 2);
    children[1]?.exit(1);
    await until(() => gaveUp.length === 1);
    expect(children).toHaveLength(2);
    expect(gaveUp[0]).toContain("2 times in a row");
  });

  test("the watchdog kills a ready server that stops answering its health route, and it restarts as after a crash", async () => {
    const answers = [true, false, false, false];
    const asked: string[] = [];
    const { server, children } = setup({
      manifest: { entry: "main.js", env: {}, watchdog: { intervalMs: 5, failures: 3 } },
      probe: async (url) => {
        asked.push(url);
        return answers.shift() ?? true;
      },
    });
    const started = server.start();
    await until(() => children.length === 1);
    children[0]?.ready();
    await started;
    await until(() => (children[0]?.killed.length ?? 0) > 0);
    expect(children[0]?.killed).toEqual(["SIGKILL"]);
    expect(asked[0]).toBe("http://127.0.0.1:52345/_akan/app/health");
    children[0]?.exit(137);
    await until(() => children.length === 2);
    expect(children).toHaveLength(2);
    await server.stop();
  });
});

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe.skipIf(process.platform === "win32")("a real server process (macOS, Linux)", () => {
  const realServer = (mode: "clean" | "stuck" | "crash", stopGrace = 300) => {
    const root = mkdtempSync(join(tmpdir(), "akan-native-real-server-"));
    const resources = join(root, "Resources");
    mkdirSync(join(resources, "server"), { recursive: true });
    writeFileSync(join(resources, "server.bunfig.toml"), "");
    writeFileSync(
      join(resources, "server", "main.js"),
      `const deaf = process.env.MODE === "crash";
const tool = Bun.spawn(deaf ? ["/bin/sh", "-c", "trap '' TERM; sleep 300"] : ["sleep", "300"], { stdio: ["ignore", "ignore", "ignore"] });
require("node:fs").writeFileSync(process.env.TOOL_PID, String(tool.pid) + " " + process.pid);
if (deaf) setTimeout(() => process.exit(1), 200);
process.on("SIGTERM", () => {});
process.on("message", (m) => {
  if (m?.type !== "shutdown") return;
  if (process.env.MODE === "stuck") for (;;) {}
  process.exit(0);
});
process.send({ type: "ready" });
`,
    );
    const pids = join(root, "pids");
    const server = createDesktopServer({
      resources,
      dataDir: join(root, "data"),
      manifest: { entry: "main.js", env: { TOOL_PID: pids, MODE: mode } },
      execPath: process.execPath,
      stopGrace,
    });
    return {
      server,
      pids: () => readFileSync(pids, "utf8").split(" ").map(Number) as [number, number],
      cleanup: () => rmSync(root, { recursive: true, force: true }),
    };
  };
  const gone = async (pid: number) => {
    for (let i = 0; i < 100 && alive(pid); i++) await Bun.sleep(20);
    return !alive(pid);
  };

  test("stop ends what the server started, after a clean shutdown too", async () => {
    const { server, pids, cleanup } = realServer("clean");
    try {
      expect((await server.start()).ready).toBe(true);
      const [tool, main] = pids();
      expect(alive(tool)).toBe(true);
      await server.stop();
      expect(await gone(main)).toBe(true);
      expect(await gone(tool)).toBe(true);
    } finally {
      cleanup();
    }
  }, 15_000);

  test("a tool deaf to SIGTERM that a crashed server left is killed when the app quits before the grace ends", async () => {
    const { server, pids, cleanup } = realServer("crash", 30_000);
    try {
      expect((await server.start()).ready).toBe(true);
      const [tool, main] = pids();
      expect(await gone(main)).toBe(true);
      await Bun.sleep(200);
      expect(alive(tool)).toBe(true);
      await server.stop();
      expect(await gone(tool)).toBe(true);
    } finally {
      cleanup();
    }
  }, 15_000);

  test("a server stuck in its shutdown, deaf to SIGTERM, is killed after the grace, with its tools", async () => {
    const { server, pids, cleanup } = realServer("stuck");
    try {
      expect((await server.start()).ready).toBe(true);
      const [tool, main] = pids();
      await server.stop();
      expect(await gone(main)).toBe(true);
      expect(await gone(tool)).toBe(true);
    } finally {
      cleanup();
    }
  }, 15_000);
});

describe("what the carried server started", () => {
  const waitFor = async (check: () => boolean) => {
    for (let i = 0; i < 500 && !check(); i++) await Bun.sleep(20);
  };

  /** On Windows the tool starts through cmd.exe, which makes no job of its own, as a `.cmd` launcher does. */
  const serverWithTool = (mode: "crash" | "run") => {
    const root = mkdtempSync(join(tmpdir(), "akan-native-server-job-"));
    const resources = join(root, "Resources");
    const pidFile = join(root, "tool.pid");
    const launcher = join(root, "tool.cmd");
    const command = process.platform === "win32" ? ["cmd", "/c", launcher] : [process.execPath, join(root, "tool.js")];
    mkdirSync(join(resources, "server"), { recursive: true });
    writeFileSync(join(resources, "server.bunfig.toml"), "");
    writeFileSync(
      join(root, "tool.js"),
      `require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
setTimeout(() => {}, 60_000);
`,
    );
    writeFileSync(launcher, `@"${process.execPath}" "%~dp0tool.js"\r\n`);
    writeFileSync(
      join(resources, "server", "main.js"),
      `const { existsSync } = require("node:fs");
Bun.spawn(${JSON.stringify(command)}, { stdio: ["ignore", "ignore", "ignore"] });
process.send({ type: "ready" });
process.on("message", (m) => m?.type === "shutdown" && process.exit(0));
if (process.env.MODE === "crash") setInterval(() => existsSync(${JSON.stringify(pidFile)}) && process.exit(1), 50);
`,
    );
    const options: DesktopServerOptions = {
      resources,
      dataDir: join(root, "data"),
      manifest: { entry: "main.js", env: { MODE: mode }, restart: 1 },
      execPath: process.execPath,
    };
    const tool = () => (existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8")) : 0);
    const cleanup = async () => {
      try {
        if (tool()) process.kill(tool(), "SIGKILL");
      } catch {}
      await Bun.sleep(200);
      rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    };
    return { root, options, tool, cleanup };
  };

  test("ends when the server crashes", async () => {
    const { options, tool, cleanup } = serverWithTool("crash");
    const server = createDesktopServer(options);
    try {
      await server.start();
      await waitFor(() => tool() > 0);
      const pid = tool();
      expect(pid).toBeGreaterThan(0);
      await waitFor(() => !alive(pid));
      expect(alive(pid)).toBe(false);
    } finally {
      await server.stop();
      await cleanup();
    }
  }, 30_000);

  test("ends when the app is killed", async () => {
    const { root, options, tool, cleanup } = serverWithTool("run");
    const script = join(root, "host.ts");
    writeFileSync(
      script,
      `import { createDesktopServer } from ${JSON.stringify(import.meta.resolve("../src/server.ts"))};
await createDesktopServer(${JSON.stringify(options)}).start();
setInterval(() => {}, 1000);
`,
    );
    const host = Bun.spawn([process.execPath, script], { stdio: ["ignore", "ignore", "inherit"] });
    try {
      await waitFor(() => tool() > 0);
      const pid = tool();
      expect(pid).toBeGreaterThan(0);
      expect(alive(pid)).toBe(true);
      host.kill("SIGKILL");
      await host.exited;
      await waitFor(() => !alive(pid));
      expect(alive(pid)).toBe(false);
    } finally {
      host.kill("SIGKILL");
      await host.exited;
      await cleanup();
    }
  }, 30_000);
});

describe("where the carried server is", () => {
  test("starting, up, restarting after a crash, up again, gave up, and stopped as the app quits", async () => {
    const states: string[] = [];
    const { server, children } = setup({ onState: (state) => void states.push(state), readyTimeout: 1000 });
    const started = server.start();
    await until(() => children.length === 1);
    children[0]?.ready();
    await started;
    expect(server.state).toBe("up");
    children[0]?.exit(1);
    await until(() => children.length === 2);
    children[1]?.ready();
    for (let n = 2; n <= MAX_FAILURES; n++) {
      await until(() => children.length === n);
      children[n - 1]?.exit(1);
    }
    await until(() => server.state === "gaveUp");
    await server.stop();
    expect(states).toEqual(["up", "restarting", "up", "restarting", "gaveUp", "stopped"]);
  });

  test("a server that fails before it is ready leaves its reason in server-output.log", async () => {
    const { server, children, root } = setup({ readyTimeout: 1000 });
    const started = server.start();
    await until(() => children.length === 1);
    children[0]?.options.onLine("booting", "stdout");
    children[0]?.options.onLine("Error: no env file for production", "stderr");
    children[0]?.ready();
    await started;
    children[0]?.options.onLine("a request log line", "stdout");
    children[0]?.exit(1);
    await until(() => children.length === 2);
    const log = readFileSync(join(root, "data", "server", "runtime", "logs", "server-output.log"), "utf8");
    expect(log).toContain("booting");
    expect(log).toContain("Error: no env file for production");
    expect(log).toContain("exited with 1");
    expect(log).not.toContain("a request log line");
  });

  test("handlers that throw do not stop the server's life: it restarts, gives up and stops as without them", async () => {
    const { server, children } = setup({
      onState: () => {
        throw new Error("state handler");
      },
      onGiveUp: () => {
        throw new Error("give-up handler");
      },
      readyTimeout: 1000,
    });
    const started = server.start();
    for (let n = 1; n <= 5; n++) {
      await until(() => children.length === n);
      children[n - 1]?.exit(1);
    }
    expect(await started).toEqual({ url: "http://127.0.0.1:52345", ready: false });
    expect(server.state).toBe("gaveUp");
    await server.stop();
    expect(server.state).toBe("stopped");
    expect(children).toHaveLength(5);
  });

  test("stopping while a restart waits or a port is picked starts nothing more", async () => {
    const { server, children } = setup({ restartDelay: () => 30, readyTimeout: 10 });
    const started = server.start();
    await until(() => children.length === 1);
    children[0]?.exit(1);
    await started;
    await server.stop();
    await Bun.sleep(60);
    expect(children).toHaveLength(1);

    let release = (_port: number) => {};
    let picks = 0;
    const picking = setup({
      freePort: () => (++picks === 1 ? Promise.resolve(52345) : new Promise<number>((resolve) => (release = resolve))),
      readyTimeout: 60,
    });
    const opened = picking.server.start();
    await until(() => picking.children.length === 1);
    picking.children[0]?.exit(1);
    await until(() => picks === 2);
    await picking.server.stop();
    release(52346);
    await opened;
    expect(picking.children).toHaveLength(1);
    expect(picking.server.state).toBe("stopped");
  });

  test("no free port: the page still gets a loopback URL, the last session's port when there was one", async () => {
    const { server, children } = setup({
      freePort: () => Promise.reject(new Error("no loopback port")),
      readyTimeout: 10,
    });
    expect(await server.start()).toEqual({ url: "http://127.0.0.1:0", ready: false });
    expect(children).toHaveLength(1);
    await server.stop();
  });

  test("server-output.log moves to .1 once it is past its limit, counting what an earlier session wrote", async () => {
    const { server, children, root } = setup({ readyTimeout: 1000 });
    const logs = join(root, "data", "server", "runtime", "logs");
    mkdirSync(logs, { recursive: true });
    writeFileSync(join(logs, "server-output.log"), "x".repeat(OUTPUT_LOG_LIMIT + 1));
    const started = server.start();
    await until(() => children.length === 1);
    children[0]?.options.onLine("after the move", "stderr");
    children[0]?.options.onLine("and one more", "stderr");
    children[0]?.ready();
    await started;
    await server.stop();
    expect(statSync(join(logs, "server-output.log.1")).size).toBe(OUTPUT_LOG_LIMIT + 1);
    expect(readFileSync(join(logs, "server-output.log"), "utf8")).toMatch(/^\S+Z after the move\n\S+Z and one more\n$/);
  });

  test("the last session's port is not reused while another program answers on it", async () => {
    const other = Bun.listen({ hostname: "0.0.0.0", port: 0, socket: { data() {} } });
    try {
      const root = mkdtempSync(join(tmpdir(), "akan-native-server-"));
      const dataDir = join(root, "data", "server");
      mkdirSync(dataDir, { recursive: true });
      writeFileSync(join(dataDir, "port"), String(other.port));
      const { spawn, children } = fakeSpawn();
      const server = createDesktopServer({
        resources: join(root, "Resources"),
        dataDir,
        manifest: { entry: "main.js", env: {} },
        spawn,
        readyTimeout: 20,
      });
      await server.start();
      expect(children[0]?.options.env.PORT).not.toBe(String(other.port));
      await server.stop();
    } finally {
      other.stop(true);
    }
  });
});

describe("the page's runtime env", () => {
  test("the launch env outranks env.runtime.json, and AKAN_NATIVE_PUBLIC_* outranks both", () => {
    const file = { PUBLIC_A: "file", PUBLIC_AKAN_SERVER_URL: "http://file" };
    expect(runtimeEnv(file, { PUBLIC_AKAN_SERVER_URL: "http://127.0.0.1:52345" }, {})).toEqual({
      PUBLIC_A: "file",
      PUBLIC_AKAN_SERVER_URL: "http://127.0.0.1:52345",
    });
    expect(
      runtimeEnv(
        file,
        { PUBLIC_AKAN_SERVER_URL: "http://127.0.0.1:52345" },
        { AKAN_NATIVE_PUBLIC_AKAN_SERVER_URL: "http://127.0.0.1:9", OTHER: "x" },
      ),
    ).toEqual({ PUBLIC_A: "file", PUBLIC_AKAN_SERVER_URL: "http://127.0.0.1:9" });
  });
});
