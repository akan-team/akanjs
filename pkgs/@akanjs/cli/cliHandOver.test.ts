import { beforeEach, describe, expect, test } from "bun:test";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { makeCliTempWorkspace, tempRoots, writeJson, writeText } from "@akanjs/devkit/test/testHelpers";
import { CliHandOver } from "./cliHandOver";
import { version as sourceVersion } from "./package.json";

const track = tempRoots();

interface Installed {
  cli?: string;
  akanjs?: string;
  bin?: unknown;
  listed?: string;
}

const localCli = `
if (process.argv.includes("wait")) {
  console.log("up");
  await new Promise(() => setInterval(() => undefined, 1000));
}
const input = process.argv.includes("read") ? await Bun.stdin.text() : "";
console.log(JSON.stringify({ args: process.argv.slice(2), input, cwd: process.cwd(), pid: process.pid }));
process.exit(7);
`;

const makeWorkspace = async ({ cli, akanjs, bin = { akan: "./index.js" }, listed = "4.0.0" }: Installed = {}) => {
  const { root } = track(await makeCliTempWorkspace());
  await writeJson(path.join(root, "package.json"), {
    name: "repo",
    ...(listed ? { devDependencies: { "@akanjs/cli": listed } } : {}),
  });
  if (cli) {
    await writeJson(path.join(root, "node_modules/@akanjs/cli/package.json"), {
      name: "@akanjs/cli",
      version: cli,
      bin,
    });
    await writeText(path.join(root, "node_modules/@akanjs/cli/index.js"), localCli);
  }
  if (akanjs) await writeJson(path.join(root, "node_modules/akanjs/package.json"), { name: "akanjs", version: akanjs });
  return root;
};

describe("CliHandOver.plan", () => {
  let cliDir = "";
  beforeEach(async () => {
    const { root } = track(await makeCliTempWorkspace());
    cliDir = root;
    await writeJson(path.join(cliDir, "package.json"), { name: "@akanjs/cli", version: "4.0.1" });
  });
  const planOf = (workspaceRoot: string, args: string[] = ["build", "shop"], env: Record<string, string> = {}) =>
    CliHandOver.plan({ cliDir, argv: ["bun", "akan", ...args], workspaceRoot, env });

  test("the workspace's CLI of another release takes every command, an older major's and a newer one's too", async () => {
    for (const cli of ["4.0.0", "3.5.2", "4.1.0-rc.1"]) {
      const root = await makeWorkspace({ cli, akanjs: cli });
      for (const args of [["build", "shop"], ["mcp"], ["--help"], ["--version"], []])
        expect(planOf(root, args)).toEqual({
          own: "4.0.1",
          cli: { entry: path.join(root, "node_modules/@akanjs/cli/index.js"), version: cli },
        });
    }
    const named = await makeWorkspace({ cli: "4.0.0", bin: "index.js" });
    expect(planOf(named).cli?.version).toBe("4.0.0");
  });

  test("this CLI runs the command where the workspace has no other release of it", async () => {
    const stay = { own: "4.0.1", cli: null };
    expect(planOf(await makeWorkspace({ cli: "4.0.1", akanjs: "4.0.0" }))).toEqual(stay);
    expect(planOf(await makeWorkspace({ listed: "" }))).toEqual(stay);
    expect(planOf(await makeWorkspace({ listed: "workspace:*" }))).toEqual(stay);
    expect(planOf("/nowhere/at/all")).toEqual(stay);
    expect(planOf(await makeWorkspace({ cli: "4.0.0", akanjs: "4.0.1" }))).toEqual(stay);
  });

  test("a CLI linked from source stays out of it", async () => {
    const root = await makeWorkspace();
    await writeJson(path.join(root, "pkgs/cli/package.json"), { version: "4.0.0", bin: { akan: "./index.ts" } });
    await writeText(path.join(root, "pkgs/cli/index.ts"), localCli);
    await mkdir(path.join(root, "node_modules/@akanjs"), { recursive: true });
    await symlink(path.join(root, "pkgs/cli"), path.join(root, "node_modules/@akanjs/cli"), "junction");
    expect(planOf(root)).toEqual({ own: "4.0.1", cli: null });
  });

  test("update, create-workspace, the override and a version asked for by name run on the CLI that was started", async () => {
    const root = await makeWorkspace({ cli: "4.0.0", akanjs: "4.0.0" });
    const stay = { own: "4.0.1", cli: null };
    for (const args of [["update"], ["update", "--tag", "rc"], ["create-workspace", "shop"]])
      expect(planOf(root, args)).toEqual(stay);
    for (const value of ["1", "true"])
      expect(planOf(root, ["build"], { AKAN_ALLOW_VERSION_MISMATCH: value })).toEqual(stay);
    expect(planOf(root, ["build"], { AKAN_ALLOW_VERSION_MISMATCH: "0" }).cli?.version).toBe("4.0.0");

    for (const place of [".bunx-501/@akanjs/cli@4.0.1", "bunx-501-@akanjs/cli@4.0.1", "_npx/5f3a"]) {
      const byName = path.join(cliDir, place, "node_modules/@akanjs/cli");
      await writeJson(path.join(byName, "package.json"), { name: "@akanjs/cli", version: "4.0.1" });
      const call = { cliDir: byName, argv: ["bun", "akan", "build"], workspaceRoot: root, env: {} };
      expect([place, CliHandOver.plan(call)]).toEqual([place, stay]);
    }
  });

  test("a CLI the workspace lists and has not whole is named with the command that brings it, and nothing of it runs", async () => {
    const problem =
      "This workspace lists @akanjs/cli, and node_modules has no whole copy of it: run `bun install`. Until then akan 4.0.1 runs here.";
    const broken = { own: "4.0.1", cli: null, problem };
    expect(planOf(await makeWorkspace())).toEqual(broken);
    expect(planOf(await makeWorkspace({ cli: "4.0.0", bin: { akan: "./gone.js" } }))).toEqual(broken);
    expect(planOf(await makeWorkspace({ cli: "4.0.0", bin: { akan: "." } }))).toEqual(broken);
    expect(planOf(await makeWorkspace({ cli: "4.0.0", bin: {} }))).toEqual(broken);
    const cut = await makeWorkspace({ cli: "4.0.0" });
    await writeFile(path.join(cut, "node_modules/@akanjs/cli/package.json"), '{ "name": "@akanjs/cl');
    expect(planOf(cut)).toEqual(broken);
    expect(planOf(cut, ["update"])).toEqual({ own: "4.0.1", cli: null });
  });
});

describe("a global akan in a workspace of another release", () => {
  let globalCli = "";
  const env = { ...process.env, AKAN_ALLOW_VERSION_MISMATCH: "" };
  beforeEach(async () => {
    const { root } = track(await makeCliTempWorkspace());
    await writeJson(path.join(root, "package.json"), { name: "@akanjs/cli", version: "4.0.1" });
    globalCli = path.join(root, "index.ts");
    await writeText(
      globalCli,
      `import path from "node:path";
import { CliHandOver } from ${JSON.stringify(path.join(import.meta.dir, "cliHandOver.ts"))};
if (process.env.NO_EXECVE) process.execve = undefined;
const call = { cliDir: path.dirname(Bun.main), argv: process.argv, workspaceRoot: process.cwd(), env: process.env };
if (!(await CliHandOver.run(call))) console.log("the global ran");
`,
    );
  });
  const akan = async (cwd: string, args: string[], { entry = globalCli, more = {} as Record<string, string> } = {}) => {
    const child = Bun.spawn([process.execPath, entry, ...args], {
      ...{ cwd, env: { ...env, ...more }, stdin: new Blob(["one\0two\n"]), stdout: "pipe", stderr: "pipe" },
    });
    const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
    return { stdout, stderr, exitCode: await child.exited, pid: child.pid };
  };

  for (const [way, more] of [
    ["replaced", {}],
    ["as a child, as on Windows", { NO_EXECVE: "1" }],
  ] as const)
    test(`arguments, stdin and the exit code arrive, and no word is added to a pipe (${way})`, async () => {
      const root = await makeWorkspace({ cli: "4.0.0", akanjs: "4.0.0" });
      const args = ["build", "read", "a b", '--title=it\'s "so"', "", "--", "$HOME *"];
      const { stdout, stderr, exitCode, pid } = await akan(root, args, { more });
      const said = JSON.parse(stdout) as { args: string[]; input: string; cwd: string; pid: number };
      expect(said).toMatchObject({ args, input: "one\0two\n" });
      expect(path.basename(said.cwd)).toBe(path.basename(root));
      expect([stderr, exitCode]).toEqual(["", 7]);
      if (process.platform !== "win32") expect(said.pid === pid).toBe(way === "replaced");
    });

  test.skipIf(process.platform === "win32")(
    "a signal ends the workspace's CLI, and whoever sent it sees that",
    async () => {
      const root = await makeWorkspace({ cli: "4.0.0" });
      for (const [more, signal, code] of [
        [{}, "SIGINT", 130],
        [{}, "SIGTERM", 143],
        [{ NO_EXECVE: "1" }, "SIGTERM", 143],
      ] as const) {
        const child = Bun.spawn([process.execPath, globalCli, "wait"], {
          cwd: root,
          env: { ...env, ...more },
          stdout: "pipe",
        });
        const reader = child.stdout.getReader();
        expect(new TextDecoder().decode((await reader.read()).value)).toBe("up\n");
        child.kill(signal);
        expect([signal, await child.exited]).toEqual([signal, code]);
        expect((await reader.read()).done).toBe(true);
      }
    },
  );

  for (const more of [{}, { NO_EXECVE: "1" }])
    test.skipIf(process.platform === "win32")(
      `a terminal gets one line of what runs, and its Ctrl+C reaches the workspace's CLI (${JSON.stringify(more)})`,
      async () => {
        const root = await makeWorkspace({ cli: "4.0.0" });
        let shown = "";
        const child = Bun.spawn([process.execPath, globalCli, "wait"], {
          cwd: root,
          env: { ...env, ...more },
          terminal: { cols: 80, rows: 24, data: (_, data) => void (shown += new TextDecoder().decode(data)) },
        });
        while (!shown.includes("up") && child.exitCode === null) await Bun.sleep(10);
        expect(shown.replaceAll("\r\n", "\n")).toBe("akan 4.0.1 → 4.0.0, this workspace's own\nup\n");
        child.terminal?.write("\x03");
        expect(await child.exited).toBe(130);
      },
    );

  test("--version reads the workspace's version and runs nothing of the folder", async () => {
    const root = await makeWorkspace({ cli: "4.0.0" });
    await writeText(path.join(root, "node_modules/@akanjs/cli/index.js"), 'await Bun.write("ran.txt", "ran");\n');
    for (const flag of ["--version", "-V"])
      expect(await akan(root, [flag])).toMatchObject({ stdout: "4.0.0\n", stderr: "global 4.0.1\n", exitCode: 0 });
    expect(await Bun.file(path.join(root, "ran.txt")).exists()).toBe(false);
  });

  test("a workspace whose CLI is not whole gets the line on stderr and the global one", async () => {
    const root = await makeWorkspace();
    const { stdout, stderr, exitCode } = await akan(root, ["build"]);
    expect([stdout, exitCode]).toEqual(["the global ran\n", 0]);
    expect(stderr).toContain("run `bun install`");
  });

  test("the entry of this package hands over before it loads a command, and answers for itself where it stays", async () => {
    const entry = path.join(import.meta.dir, "index.ts");
    const other = await makeWorkspace({ cli: "3.5.2", akanjs: "3.5.2" });
    const { stdout, exitCode } = await akan(other, ["library-status"], { entry });
    expect([(JSON.parse(stdout) as { args: string[] }).args, exitCode]).toEqual([["library-status"], 7]);

    const same = await makeWorkspace({ cli: sourceVersion, akanjs: sourceVersion });
    expect(await akan(same, ["--version"], { entry })).toMatchObject({ stdout: `${sourceVersion}\n`, stderr: "" });
  });
});
