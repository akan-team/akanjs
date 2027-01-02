import { afterAll, afterEach, beforeAll, beforeEach, spyOn } from "bun:test";
import fs from "node:fs";
import { mkdir, mkdtemp, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { TestFolders } from "../../../akanjs/test/testFolders";
import { noInstall } from "../util/noInstall";

export { TestFolders };

// Executors are imported on first use: they load akanjs/base, which patches the String/Boolean/Date globals.
const executors = () => import("@akanjs/devkit/executors");

export interface CallRecord {
  name: string;
  args: unknown[];
}

export const createCallRecorder = () => {
  const calls: CallRecord[] = [];
  return {
    calls,
    /** `Returns` only types the stub: it always returns `undefined`, so use it where the result is not read. */
    record<Returns = void>(name: string, ...args: unknown[]): Returns {
      calls.push({ name, args });
      return undefined as unknown as Returns;
    },
    names() {
      return calls.map((call) => call.name);
    },
  };
};

export const createFakeSpinner = (recorder = createCallRecorder()) => ({
  succeed: (message?: string) => recorder.record("spinner.succeed", message),
  fail: (message?: string) => recorder.record("spinner.fail", message),
});

export const createFakeExecutor = <Extra extends object = object>(
  name: string,
  extra: Extra = {} as Extra,
  recorder = createCallRecorder(),
) =>
  ({
    name,
    cwdPath: `/workspace/${name}`,
    workspaceRoot: "/workspace",
    spinning: (message: string) => {
      recorder.record(`${name}.spinning`, message);
      return createFakeSpinner(recorder);
    },
    spawn: async (...args: unknown[]) => {
      recorder.record(`${name}.spawn`, ...args);
      return "";
    },
    exec: async (...args: unknown[]) => {
      recorder.record(`${name}.exec`, ...args);
      return "";
    },
    scan: async (...args: unknown[]) => {
      recorder.record(`${name}.scan`, ...args);
      return { name };
    },
    scanSync: async (...args: unknown[]) => {
      recorder.record(`${name}.scanSync`, ...args);
      return { name };
    },
    //? `PkgExecutor.from(fake, name)` reads `.workspace`; without one it falls back to `fromRoot()`, which forks git.
    get workspace(): unknown {
      return this;
    },
    ...extra,
  }) as Extra & {
    name: string;
    cwdPath: string;
    workspaceRoot: string;
    spinning: (message: string) => ReturnType<typeof createFakeSpinner>;
    spawn: (...args: unknown[]) => Promise<string>;
    exec: (...args: unknown[]) => Promise<string>;
    scan: (...args: unknown[]) => Promise<{ name: string }>;
    scanSync: (...args: unknown[]) => Promise<{ name: string }>;
  };

//? Windows can show a child's exit before the last message it sent and before its channel closes.
export const withExitSeenFirst = async <T>(run: () => Promise<T>): Promise<T> => {
  type Callback = (...args: never[]) => unknown;
  const spawn = Bun.spawn;
  const after = (callback?: Callback) =>
    callback && ((...args: never[]) => void setTimeout(() => callback(...args), 50));
  const late = spyOn(Bun, "spawn").mockImplementation(((
    command: string[],
    options: { ipc?: Callback; onDisconnect?: Callback },
  ) =>
    spawn(command, {
      ...options,
      ipc: after(options.ipc),
      onDisconnect: after(options.onDisconnect),
    } as Parameters<typeof Bun.spawn>[1])) as typeof Bun.spawn);
  try {
    return await run();
  } finally {
    late.mockRestore();
  }
};

/**
 * For temporary apps that need this package's `node_modules` above them. A glob passes over a folder whose name begins
 * with a dot, so the tests beside them that read the package's sources never meet an app that is being removed.
 */
export const checkoutTempDir = path.join(import.meta.dir, "../local/.apps");

const killedRunMs = 60 * 60_000;

//? A run that was killed removed nothing, and what it left in a package's own folder is there for every later run.
const sweepKilledRuns = async (dir: string) => {
  for (const name of (await readdir(dir)).filter((name) => name.startsWith("akan-cli-"))) {
    const left = await stat(path.join(dir, name)).catch(() => null);
    if (left && Date.now() - left.mtimeMs > killedRunMs)
      await rm(path.join(dir, name), { recursive: true, force: true });
  }
};

export const makeCliTempWorkspace = async (parentDir = os.tmpdir()) => {
  await mkdir(parentDir, { recursive: true });
  if (parentDir !== os.tmpdir()) await sweepKilledRuns(parentDir);
  const root = await mkdtemp(path.join(parentDir, "akan-cli-"));
  //? The CLI recognises a workspace root by an apps/, libs/ or pkgs/ folder beside package.json and tsconfig.json.
  await mkdir(path.join(root, "apps"));
  await writeText(path.join(root, ".gitignore"), "");
  await writeText(
    path.join(root, ".env"),
    ["AKAN_PUBLIC_REPO_NAME=repo", "AKAN_PUBLIC_SERVE_DOMAIN=localhost", "AKAN_PUBLIC_ENV=local", ""].join("\n"),
  );
  const { WorkspaceExecutor } = await executors();
  const workspace = new WorkspaceExecutor({ workspaceRoot: root, repoName: "repo" });
  return { root, workspace };
};

// Registers the afterEach that removes the root of every value the returned tracker was handed.
export const tempRoots = (remove = TestFolders.remove) => {
  const roots: string[] = [];
  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => remove(root)));
  });
  return <Temp extends { root: string }>(temp: Temp) => {
    roots.push(temp.root);
    return temp;
  };
};

// Registers the afterEach that removes every directory the returned factory created.
export const tempDirs = (prefix: string, remove?: (root: string) => Promise<void>) => {
  const track = tempRoots(remove);
  return async () => track({ root: await mkdtemp(path.join(os.tmpdir(), prefix)) }).root;
};

export const isolateEnv = (env: Record<string, string> = {}) => {
  const originalEnv = { ...process.env };
  beforeEach(() => {
    process.env = { ...originalEnv, ...env };
  });
  afterEach(() => {
    process.env = { ...originalEnv };
  });
};

/** The processor time `run` took of this process: what an input costs, where the clock also counts who else is busy. */
export const cpuMsOf = (run: () => unknown) => {
  const started = process.cpuUsage();
  run();
  return process.cpuUsage(started).user / 1000;
};

export const writeText = async (filePath: string, content: string) => {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, content);
};

/** A source last saved a minute ago, so that no watcher begun now can take it for a save of this moment. */
export const seedOld = async (root: string, rel: string, content = "export const x = 1;\n") => {
  const abs = path.join(root, rel);
  await writeText(abs, content);
  const before = new Date(Date.now() - 60_000);
  await utimes(abs, before, before);
  return abs;
};

export const until = async (seen: () => boolean, timeoutMs: number) => {
  const deadline = Date.now() + timeoutMs;
  while (!seen() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
  return seen();
};

export const writeJson = async (filePath: string, value: object) => {
  await writeText(filePath, `${JSON.stringify(value, null, 2)}\n`);
};

export const printedInOwnProcess = async (script: string, cwd: string): Promise<unknown> => {
  const proc = Bun.spawn([process.execPath, noInstall, "--eval", script], { cwd, stdout: "pipe", stderr: "pipe" });
  const [code, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  if (code !== 0) throw new Error(`the script exited with code ${code}:\n${stderr}`);
  return JSON.parse(stdout.trim().split("\n").at(-1) ?? "null");
};

export const heldMtimeIndex = () => {
  const primes: PromiseWithResolvers<string[]>[] = [];
  const scans: PromiseWithResolvers<string[]>[] = [];
  class SourceMtimeIndex {
    #primed = false;
    readonly trackedFileCount = 0;
    readonly coverageGaps: { path: string; code: string }[] = [];
    readonly hasUnsettledDirs = false;
    readonly scanMs = 0;
    tracks() {
      return true;
    }
    settlesIn() {
      return 0;
    }
    get primed() {
      return this.#primed;
    }
    async prime() {
      const gate = Promise.withResolvers<string[]>();
      primes.push(gate);
      const written = await gate.promise;
      this.#primed = true;
      return written;
    }
    collectChanges() {
      const scan = Promise.withResolvers<string[]>();
      scans.push(scan);
      return scan.promise;
    }
  }
  return { SourceMtimeIndex, primes, scans };
};

/** Stands in for `fs.watch` in the test file that calls it: a watcher hears what the returned function reports, and nothing else. */
export const reportsByHand = () => {
  type Listener = (event: string, filename: string) => void;
  const listeners = new Map<string, Listener>();
  const watching = { on: () => watching, close: () => undefined };
  const watch = spyOn(fs, "watch");
  beforeAll(() => {
    watch.mockImplementation(((root: string, _options: object, listener: Listener) => {
      listeners.set(root, listener);
      return watching;
    }) as unknown as typeof fs.watch);
  });
  beforeEach(() => listeners.clear());
  afterAll(() => watch.mockRestore());
  return (root: string, ...files: string[]) => {
    const listener = listeners.get(path.resolve(root));
    if (!listener) throw new Error(`nothing watches ${root}`);
    for (const file of files) listener("change", path.relative(root, file));
  };
};

const repoRoot = path.resolve(import.meta.dir, "../../../..");

//? Through stdin under a repo-relative name, so the repo's own [fmt] table judges content kept elsewhere. The name
//? must be one .gitignore does not list, or the text comes back as it went in.
export const formatWithBun = async (content: string, repoPath: string) => {
  const proc = Bun.spawn([process.execPath, "fmt", "--no-script", `--stdin-filepath=${repoPath}`], {
    cwd: repoRoot,
    stdin: new Blob([content]),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [output, error, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (exitCode !== 0) throw new Error(`bun fmt could not format ${repoPath}: ${error.trim()}`);
  return output;
};

const tsconfigJson = { compilerOptions: { target: "ESNext", paths: {} } };

export const createTempApp = async (appName = "demo", parentDir?: string) => {
  const { root, workspace } = await makeCliTempWorkspace(parentDir);
  await writeJson(path.join(root, "package.json"), {
    name: "repo",
    version: "1.0.0",
    description: "repo",
    dependencies: {
      react: "19.0.0",
      "react-dom": "19.0.0",
      "react-server-dom-webpack": "19.0.0",
    },
  });
  await writeJson(path.join(root, "tsconfig.json"), { ...tsconfigJson, references: [] });
  await writeJson(path.join(root, "apps", appName, "tsconfig.json"), tsconfigJson);
  await writeJson(path.join(root, "apps", appName, "package.json"), {
    name: appName,
    version: "1.0.0",
    description: appName,
    dependencies: {},
    devDependencies: {},
  });
  await writeText(path.join(root, "apps", appName, "akan.config.ts"), "export default {};\n");
  await mkdir(path.join(root, "apps", appName, "lib", "__scalar"), { recursive: true });
  const app = (await executors()).AppExecutor.from(workspace, appName);
  return { root, workspace, app };
};

export const createTempLib = async (libName = "shared") => {
  const { root, workspace } = await makeCliTempWorkspace();
  await writeJson(path.join(root, "package.json"), {
    name: "repo",
    version: "1.0.0",
    description: "repo",
    dependencies: {},
    devDependencies: {},
  });
  await writeJson(path.join(root, "tsconfig.json"), { ...tsconfigJson, references: [] });
  const lib = (await executors()).LibExecutor.from(workspace, libName);
  return { root, workspace, lib };
};

/** Writes a library into a temporary workspace; an app uses it once a file of the app imports `@libs/<name>`. */
export const writeTempLib = async (root: string, libName: string, files: Record<string, string> = {}) => {
  const libDir = path.join(root, "libs", libName);
  await writeJson(path.join(libDir, "package.json"), { type: "module", name: `@${libName}`, version: "0.0.1" });
  await writeJson(path.join(libDir, "tsconfig.json"), tsconfigJson);
  await writeText(path.join(libDir, "akan.config.ts"), "export default {};\n");
  await mkdir(path.join(libDir, "lib", "__scalar"), { recursive: true });
  for (const [file, content] of Object.entries(files)) await writeText(path.join(libDir, file), content);
};

export const createTempPackage = async (pkgName = "@sample/tool") => {
  const { root, workspace } = await makeCliTempWorkspace();
  await writeJson(path.join(root, "package.json"), {
    name: "repo",
    version: "1.0.0",
    description: "repo",
    dependencies: { lodash: "4.0.0" },
    devDependencies: { typescript: "6.0.0" },
  });
  await writeJson(path.join(root, "tsconfig.json"), tsconfigJson);
  await writeJson(path.join(root, "pkgs", pkgName, "package.json"), {
    name: pkgName,
    version: "0.1.0",
    description: "tool",
    exports: {},
  });
  await writeJson(path.join(root, "pkgs", pkgName, "tsconfig.json"), tsconfigJson);
  await writeText(path.join(root, "pkgs", pkgName, "index.ts"), 'import "lodash";\nexport const value = 1;\n');
  const pkg = (await executors()).PkgExecutor.from(workspace, pkgName);
  return { root, workspace, pkg };
};

export const createTempModule = async (moduleName = "post") => {
  const { root, workspace, app } = await createTempApp("demo");
  const module = (await executors()).ModuleExecutor.from(app, moduleName);
  return { root, workspace, app, module };
};
