import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import * as fs from "node:fs";
import * as fsPromises from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { TestFolders } from "./testFolders";

const { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } = fs;

describe("the folders a test file makes", () => {
  let folder = "";
  beforeEach(() => {
    folder = mkdtempSync(path.join(os.tmpdir(), "akan-folders-"));
  });
  afterEach(() => TestFolders.removeNow(folder));

  const probe = (how: string) =>
    //? In this folder no `bunfig.toml` gives the file a temp folder of its own, which would go with all it holds.
    Bun.spawn(["bun", "test", "--isolate", "./testFoldersProbe.fixture.ts"], {
      cwd: import.meta.dir,
      env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AKAN_"))),
        PROBE_HOW: how,
        TMPDIR: folder,
        TMP: folder,
        TEMP: folder,
      },
      stdout: "pipe",
      stderr: "pipe",
    });

  test.each([
    ["passes with its drivers open", "open", 0],
    ["fails with its drivers open", "fails", 1],
    ["cannot open a driver again", "restart", 0],
    ["stops its server in a hook of its own", "server", 0],
  ])(
    "are gone when it %s",
    async (_, how, code) => {
      const child = probe(how);
      const [text] = await Promise.all([new Response(child.stderr).text(), child.exited]);
      expect(text).toContain(code ? "1 fail" : "1 pass");
      expect(child.exitCode).toBe(code);
      expect(readdirSync(folder)).toEqual([]);
    },
    30_000,
  );

  test.skipIf(process.platform === "win32").each(["SIGTERM", "SIGINT", "SIGALRM"] as const)(
    "are gone when %s stops it, which still ends it",
    async (signal) => {
      const child = probe("signal");
      const decoder = new TextDecoder();
      let said = "";
      for await (const chunk of child.stdout) {
        said += decoder.decode(chunk);
        if (said.includes("OPEN")) break;
      }
      expect(said).toContain("OPEN 1");
      child.kill(signal);
      await child.exited;
      expect(child.signalCode ?? child.exitCode).toBeOneOf([signal, 128 + os.constants.signals[signal]]);
      expect(readdirSync(folder)).toEqual([]);
    },
    30_000,
  );
});

describe("removing a folder something of the test ran in", () => {
  const real = { rm: fsPromises.rm, rmSync };
  let refusals: string[] = [];
  const refuse = () => {
    const code = refusals.shift();
    if (code) throw Object.assign(new Error(code), { code });
  };
  beforeEach(() => {
    mock.module("node:fs/promises", () => ({
      ...fsPromises,
      rm: async (...args: Parameters<typeof real.rm>) => {
        refuse();
        await real.rm(...args);
      },
    }));
    mock.module("node:fs", () => ({
      ...fs,
      rmSync: (...args: Parameters<typeof real.rmSync>) => {
        refuse();
        real.rmSync(...args);
      },
    }));
  });
  afterEach(() => {
    refusals = [];
    mock.module("node:fs/promises", () => ({ ...fsPromises, rm: real.rm }));
    mock.module("node:fs", () => ({ ...fs, rmSync: real.rmSync }));
  });

  test.each([
    ["remove", async (dir: string) => await TestFolders.remove(dir)],
    ["removeNow", async (dir: string) => TestFolders.removeNow(dir)],
  ])("%s waits for Windows to let go of it, and hands on any other failure", async (_, remove) => {
    const { dir } = TestFolders.make("akan-folders-held");
    refusals = ["EBUSY", "EPERM", "ENOTEMPTY"];
    await remove(dir);
    expect(refusals).toEqual([]);
    expect(existsSync(dir)).toBe(false);
    refusals = ["EACCES", "EBUSY"];
    await expect(remove(dir)).rejects.toThrow("EACCES");
    expect(refusals).toEqual(["EBUSY"]);
  });

  //? A `rm` of its own passes on every other system, and fails now and then on a Windows runner.
  test("is left to these two by every test that starts a server, a database or a process", () => {
    const root = path.resolve(import.meta.dir, "../../..");
    const starts =
      /Bun\.(spawn|serve|listen)|spawnSync|new Database\(|[Ss]qlite|AkanServer|new AkanApp|HostedApps|RscWorker|LogControlSocket|LogWriter/;
    const removes = /\brm(Sync)?\([\w.#]+, \{ recursive: true, force: true\b/;
    const onWindows = ["pkgs/akanjs", "pkgs/@akanjs/devkit", "pkgs/@akanjs/cli", "pkgs/@akanjs/code"];
    //? From the disk, not from git: the host that deploys the docs site gets the tree without its `.git`.
    const tests = new Bun.Glob("**/*.{test,spec,fixture}.{ts,tsx}");
    const own = onWindows
      .flatMap((dir) => [...tests.scanSync({ cwd: path.join(root, dir) })].map((file) => path.join(dir, file)))
      .filter((file) => !/[\\/](node_modules|dist)[\\/]/.test(file));
    expect(own.length).toBeGreaterThan(500);
    const removing = own.filter((file) => {
      const text = readFileSync(path.join(root, file), "utf8");
      return starts.test(text) && removes.test(text);
    });
    expect(removing, "remove the folder with TestFolders.remove or removeNow").toEqual([]);
  });
});
