import { afterEach, describe, expect, test } from "bun:test";
import path from "node:path";
import { TestFolders } from "../../test/testFolders";
import { hasPosixSignals } from "./hostPlatform";

type Server = Bun.Subprocess<"ignore", "ignore", "inherit">;

const ways = {
  "a shutdown message": (server: Server) => server.send({ type: "shutdown" }),
  "a lost parent": (server: Server) => server.disconnect(),
  SIGTERM: (server: Server) => server.kill("SIGTERM"),
  SIGINT: (server: Server) => server.kill("SIGINT"),
};
type Way = keyof typeof ways;

describe("a server told to stop in two ways at once, with an exit listener that lets waiting work run", () => {
  const cleanups: (() => Promise<unknown>)[] = [];
  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  });

  const toldBy = async (first: Way, second: Way) => {
    const { dir, remove } = TestFolders.make("akan-process-exit");
    const log = path.join(dir, "log");
    const ready = Promise.withResolvers<void>();
    const server: Server = Bun.spawn(["bun", path.join(import.meta.dir, "processExit.instance.ts")], {
      stdio: ["ignore", "ignore", "inherit"],
      env: { ...process.env, PROCESS_EXIT_LOG: log },
      ipc: () => ready.resolve(),
    });
    cleanups.push(remove, async () => {
      server.kill("SIGKILL");
      await server.exited;
    });
    await ready.promise;
    ways[first](server);
    ways[second](server);
    const code = await server.exited;
    return { said: (await Bun.file(log).text()).trim().split("\n"), code, signal: server.signalCode };
  };

  const left = { said: ["first listener", "last listener, code 0"], code: 0, signal: null };

  test.each<[Way, Way]>([
    ["a shutdown message", "a shutdown message"],
    ["a shutdown message", "a lost parent"],
  ])("%s and %s: it leaves once, and every listener is called", async (first, second) => {
    expect(await toldBy(first, second)).toEqual(left);
  });

  //? On Windows a signal runs no handler: it ends the process.
  test.skipIf(!hasPosixSignals()).each<[Way, Way]>([
    ["SIGTERM", "SIGINT"],
    ["SIGTERM", "a shutdown message"],
    ["SIGINT", "a lost parent"],
  ])("%s and %s: it leaves once, and every listener is called", async (first, second) => {
    expect(await toldBy(first, second)).toEqual(left);
  });
});
