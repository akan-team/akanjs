import { afterEach, describe, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AkanError } from "akanjs/base";
import { Logger, type LogRecord } from "akanjs/common";
import { TestFolders } from "../../test/testFolders";
import type { BaseBuildArtifact } from "../buildArtifact";
import { RscWorker } from "./rscWorkerHost";

const workerSource = `import fs from "node:fs";
process.on("disconnect", () => process.exit(0));
process.on("message", (message) => {
  if (message.type === "init") process.send?.({ type: "ready" });
  if (message.type === "liveness") process.send?.({ type: "alive" });
  if (message.type !== "render") return;
  const { pathname } = new URL(message.url);
  if (pathname === "/loop") fs.writeFileSync(import.meta.dir + "/looping", "");
  while (pathname === "/loop") {}
  if (pathname === "/slow") Bun.sleepSync(800);
  process.send?.({ type: "not-found", requestId: message.requestId });
});
process.send?.({ type: "hello" });
`;

const envKeys = ["AKAN_RSC_WORKER_PATH", "AKAN_RSC_WORKER_HUNG_SECONDS", "AKAN_COMMAND_TYPE", "NODE_ENV"] as const;
const saved = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  for (const key of envKeys) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

const start = async (hungSeconds: string) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "akan-rsc-watch-"));
  fs.writeFileSync(path.join(dir, "worker.ts"), workerSource);
  process.env.AKAN_RSC_WORKER_PATH = path.join(dir, "worker.ts");
  process.env.AKAN_RSC_WORKER_HUNG_SECONDS = hungSeconds;
  process.env.NODE_ENV = "production";
  const errors: string[] = [];
  const onRecord = ({ record }: { record: LogRecord }) => {
    if (record.name === "RscWorker" && record.level === "error") errors.push(record.message);
  };
  cleanups.push(Logger.addSink(onRecord));
  const rsc = new RscWorker({ pagesBundlePath: "pages.js", pagesBundleBuildId: 1 } as unknown as BaseBuildArtifact);
  const pid = () => rsc.getMetrics().rscWorkerPid ?? 0;
  cleanups.push(() => {
    process.kill(pid(), "SIGKILL");
    rsc.kill();
    TestFolders.removeNow(dir);
  });
  await rsc.ready;
  const render = (pathname: string, signal?: AbortSignal) =>
    rsc.renderWithMeta(new Request(`http://localhost${pathname}?q=secret`), { signal });
  const looping = async () => {
    while (!fs.existsSync(path.join(dir, "looping"))) await Bun.sleep(5);
    //? Its answers from before the loop are in the channel by now; a turn of the event loop reads them.
    await Bun.sleep(20);
  };
  return { rsc, pid, render, errors, looping, restarts: () => rsc.getMetrics().rscWorkerRestartCount };
};

/** A worker whose checks come when the test takes a turn, a hundred seconds apart otherwise. */
const startByHand = async () => {
  const { setInterval: realInterval } = globalThis;
  let check: () => void = () => undefined;
  const timers = spyOn(globalThis, "setInterval").mockImplementation(((run: () => void, ms?: number) => {
    if (ms === 100_000) check = run;
    return realInterval(run, ms);
  }) as typeof setInterval);
  cleanups.push(() => timers.mockRestore());
  const started = await start("1200");
  const turn = (times = 1) => {
    for (let idx = 0; idx < times; idx += 1) check();
  };
  return { ...started, turn };
};

const codeOf = (error: unknown) => (error instanceof AkanError ? error.code : error);

describe("RscWorker that answers no ping", () => {
  test("is replaced, its page is named in the log, and only the pages that came later may be drawn again", async () => {
    const { pid, render, errors, restarts } = await start("1.2");
    const stuck = pid();
    const looping = render("/loop").catch((error: unknown) => error);
    await Bun.sleep(500);
    const behind = render("/later").catch((error: unknown) => error);

    expect(AkanError.is(await looping, "rscWorkerFailed")).toBe(true);
    expect(AkanError.is(await behind, "rscWorkerStopped")).toBe(true);
    expect((await render("/x")).type).toBe("not-found");
    expect(pid()).not.toBe(stuck);
    expect(restarts()).toBe(1);
    expect(errors.join("\n")).toContain("it was rendering /loop");
    expect(errors.join("\n")).not.toContain("/later");
    expect(errors.join("\n")).not.toContain("secret");
  }, 20_000);

  test("takes all who asked for that page with it, by any query, and leaves every other page to the next worker", async () => {
    const { render, looping, turn, errors } = await startByHand();
    const first = render("/loop").catch(codeOf);
    await looping();
    turn();
    const waiting = ["/loop", "/loop?page=2", "/loop/2", "/x"].map(async (address) => render(address).catch(codeOf));
    turn(13);

    expect(await first).toBe("rscWorkerFailed");
    expect(await Promise.all(waiting)).toEqual([
      "rscWorkerFailed",
      "rscWorkerFailed",
      "rscWorkerStopped",
      "rscWorkerStopped",
    ]);
    expect(errors.join("\n")).toEndWith("it was rendering /loop");
    expect((await render("/x")).type).toBe("not-found");
  }, 20_000);

  test("is not blamed on a page that was sent once it hung, before the next check", async () => {
    const { render, looping, turn, errors } = await startByHand();
    const first = render("/loop").catch(codeOf);
    await looping();
    const waiting = ["/x", "/slow"].map(async (address) => render(address).catch(codeOf));
    turn(14);

    expect(await first).toBe("rscWorkerFailed");
    expect(await Promise.all(waiting)).toEqual(["rscWorkerStopped", "rscWorkerStopped"]);
    expect(errors.join("\n")).toEndWith("it was rendering /loop");
    expect((await render("/x")).type).toBe("not-found");
  }, 20_000);

  test("is replaced when the caller of the page that loops has left", async () => {
    const { pid, render, errors, looping } = await start("1.2");
    const stuck = pid();
    const caller = new AbortController();
    const left = render("/loop", caller.signal).catch(() => undefined);
    await looping();
    caller.abort();
    await left;

    while (pid() === stuck) await Bun.sleep(20);
    expect((await render("/x")).type).toBe("not-found");
    expect(errors.join("\n")).toContain("/loop");
  }, 20_000);

  test("stays under `akan start`, where a debugger may hold it, and with a limit of 0", async () => {
    process.env.AKAN_COMMAND_TYPE = "start";
    const dev = await start("0.1");
    void dev.render("/loop").catch(() => undefined);
    await Bun.sleep(1_000);
    expect(dev.restarts()).toBe(0);
    delete process.env.AKAN_COMMAND_TYPE;

    const off = await start("0");
    void off.render("/loop").catch(() => undefined);
    await Bun.sleep(1_000);
    expect(off.restarts()).toBe(0);
  }, 20_000);
});

describe("RscWorker that answers late", () => {
  test("stays when a render computes for less than the limit", async () => {
    const { render, restarts } = await start("3");
    expect((await render("/slow")).type).toBe("not-found");
    expect((await render("/slow")).type).toBe("not-found");
    expect(restarts()).toBe(0);
  }, 20_000);

  test("stays when the server itself stood still for longer than the limit", async () => {
    const { pid, render, restarts } = await start("3");
    const before = pid();
    await Bun.sleep(400);
    Bun.sleepSync(3_600);
    await Bun.sleep(400);
    expect((await render("/x")).type).toBe("not-found");
    expect(pid()).toBe(before);
    expect(restarts()).toBe(0);
  }, 20_000);
});
