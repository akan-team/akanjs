import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createTempApp, tempRoots } from "../test/testHelpers";
import { BuildLock } from "./buildLock";

const track = tempRoots();
const helpers = path.join(import.meta.dir, "../executors/index.ts");

/** Another process's build of the app at `root`, which goes on until it is killed. */
const buildElsewhere = async (root: string, name: string) => {
  const script = `const { AppExecutor, WorkspaceExecutor } = await import(${JSON.stringify(helpers)});
const { BuildLock } = await import(${JSON.stringify(path.join(import.meta.dir, "buildLock.ts"))});
const app = AppExecutor.from(new WorkspaceExecutor({ workspaceRoot: ${JSON.stringify(root)}, repoName: "repo" }), ${JSON.stringify(name)});
await BuildLock.run(app, async () => { process.stdout.write("building\\n"); await Bun.sleep(60_000); });`;
  const child = Bun.spawn([process.execPath, "--eval", script], { stdio: ["ignore", "pipe", "inherit"] });
  const reader = child.stdout.getReader();
  await reader.read();
  reader.releaseLock();
  return {
    pid: child.pid,
    kill: () => child.kill("SIGKILL"),
    [Symbol.asyncDispose]: async () => {
      child.kill("SIGKILL");
      await child.exited;
    },
  };
};

describe("BuildLock", () => {
  test("has a second build of an app wait for the first, and says whose it waits for", async () => {
    const { app, root } = track(await createTempApp("demo"));
    await using first = await buildElsewhere(root, "demo");
    const said: string[] = [];
    app.logger.info = (line: string) => void said.push(line);

    let isBuilding = false;
    const second = BuildLock.run(app, async () => {
      isBuilding = true;
      return "built";
    });
    await Bun.sleep(500);
    expect(isBuilding).toBe(false);
    expect(said).toEqual([`Another build of demo (process ${first.pid}) is running; waiting for it`]);

    first.kill();
    expect(await second).toBe("built");
  }, 20_000);

  test("takes turns in one process, and goes on at once inside a build that has it", async () => {
    const { app } = track(await createTempApp("demo"));
    const order: string[] = [];
    const build = (name: string) =>
      BuildLock.run(app, async () => {
        order.push(`${name} starts`);
        await BuildLock.run(app, async () => await Bun.sleep(20));
        order.push(`${name} ends`);
      });
    await Promise.all([build("a"), build("b")]);
    const [first, second] = order[0] === "a starts" ? ["a", "b"] : ["b", "a"];
    expect(order).toEqual([`${first} starts`, `${first} ends`, `${second} starts`, `${second} ends`]);
  });

  test("lets a verify build run beside a build, for it writes a folder of its own", async () => {
    const { app } = track(await createTempApp("demo"));
    const full = BuildLock.pathOf(app);
    app.useVerifyDist();
    expect(BuildLock.pathOf(app)).not.toBe(full);
  });

  test("keeps the server a running desktop build staged from `akan start`, which clears a finished one's", async () => {
    const { app, root } = track(await createTempApp("demo"));
    const staged = path.join(app.cwdPath, ".akan", "desktop", "server", "main.js");
    await mkdir(path.dirname(staged), { recursive: true });
    await writeFile(staged, "");
    {
      await using _build = await buildElsewhere(root, "demo");
      await app.prepareCommand("start");
      expect(existsSync(staged)).toBe(true);
    }
    await app.prepareCommand("start");
    expect(existsSync(staged)).toBe(false);
  }, 20_000);
});
