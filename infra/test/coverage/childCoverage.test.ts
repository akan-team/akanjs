import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const fixture = path.join(import.meta.dir, "child.fixture.ts");
let out = "";
beforeEach(async () => {
  out = await mkdtemp(path.join(os.tmpdir(), "akan-child-coverage-"));
});
afterEach(async () => await rm(out, { recursive: true, force: true }));

const start = (...command: string[]) =>
  Bun.spawn(command, {
    cwd: import.meta.dir,
    env: {
      ...process.env,
      CHILD_COVERAGE_DIR: out,
      BUN_OPTIONS: `--preload=${path.join(import.meta.dir, "childCoverage.preload.ts")}`,
    },
    stdout: "pipe",
    stderr: "inherit",
  });

const missedLines = async () => {
  const reports = await Promise.all(
    (await readdir(out)).map(async (name) => (await Bun.file(path.join(out, name)).json()) as Record<string, string>),
  );
  return reports.map((report) => report["infra/test/coverage/child.fixture.ts"]);
};

describe("the coverage of a child process", () => {
  test("is one file for the lines each did not run, however many ran the same", async () => {
    const children = [start("bun", fixture), start("bun", fixture)];
    expect(await Promise.all(children.map(async (child) => await child.exited))).toEqual([0, 0]);
    expect(await missedLines()).toEqual(["4-5,9-10,12-17"]);
  });

  test("is written for a module imported with a query, and beside one that has no source", async () => {
    const child = start("bun", "-e", 'await import("./child.fixture.ts?v=1"); await import("../../../package.json");');
    expect(await child.exited).toBe(0);
    expect(await missedLines()).toEqual(["4-5,9-10,12-17"]);
  });

  test("lets a child that asks for its exit twice call every listener of its own", async () => {
    const child = start(
      "bun",
      "-e",
      `process.on("exit", () => console.info("tidied"));
      const stopped = Bun.sleep(1);
      for (const code of [0, 0]) void stopped.then(() => process.exit(code));`,
    );
    expect(await child.stdout.text()).toBe("tidied\n");
    expect(await child.exited).toBe(0);
  });

  test.skipIf(process.platform === "win32")("is written before a SIGTERM ends it, which still does", async () => {
    const child = start("bun", fixture, "waits");
    await child.stdout.getReader().read();
    child.kill();
    await child.exited;
    expect(child.signalCode).toBe("SIGTERM");
    expect(await missedLines()).toEqual(["9-10,12-17"]);
  });

  test.skipIf(process.platform === "win32")("leaves a child that handles SIGTERM to end as it does", async () => {
    const child = start("bun", fixture, "handles");
    await child.stdout.getReader().read();
    child.kill();
    expect(await child.exited).toBe(7);
    expect(await missedLines()).toContain("11-18");
  });

  test.skipIf(process.platform === "win32")(
    "is not waited for by a child that ends once it listens alone",
    async () => {
      const child = start("bun", fixture, "leaves");
      await child.stdout.getReader().read();
      child.kill();
      await child.exited;
      expect(child.signalCode).toBe("SIGTERM");
    },
  );
});
