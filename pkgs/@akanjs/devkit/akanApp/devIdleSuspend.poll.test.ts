import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import type { Logger } from "akanjs/common";
import type { ChangeBatch } from "akanjs/server/buildContract";
import type { App } from "../commandDecorators";
import { tempDirs, writeText } from "../test/testHelpers";

let root = "";
mock.module("../frontendBuild/watchRootResolver", () => ({
  WatchRootResolver: class {
    async resolve() {
      return [root];
    }
  },
}));

const { DevIdleSuspend } = await import("./devIdleSuspend");

const logger = {
  info: () => undefined,
  verbose: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as unknown as Logger;
const makeRoot = tempDirs("akan-idle-suspend-poll-");
const until = async (seen: () => boolean, timeoutMs: number) => {
  const deadline = Date.now() + timeoutMs;
  while (!seen() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
  return seen();
};

let previous: string | undefined;
beforeEach(() => {
  previous = process.env.AKAN_DEV_IDLE_SUSPEND_MS;
  process.env.AKAN_DEV_IDLE_SUSPEND_MS = "5";
});
afterEach(() => {
  if (previous === undefined) delete process.env.AKAN_DEV_IDLE_SUSPEND_MS;
  else process.env.AKAN_DEV_IDLE_SUSPEND_MS = previous;
});

test("a save wakes the suspended host though the file watcher never reports it", async () => {
  root = await makeRoot();
  const source = path.join(root, "webkit/useShell.tsx");
  await writeText(source, "export const x = 0;\n");
  const silentWatcher = { on: () => silentWatcher, close: () => undefined };
  const watch = spyOn(fs, "watch").mockImplementation((() => silentWatcher) as unknown as typeof fs.watch);
  let released = 0;
  const wokenWith: (ChangeBatch | null)[] = [];
  const idle = new DevIdleSuspend(
    {} as App,
    { logger },
    {
      readiness: () => ({ builderReady: true, backendReady: true, buildFailed: false, restartPending: false }),
      release: () => {
        released++;
      },
      wake: async (batch) => {
        wokenWith.push(batch);
      },
      wakeFailed: () => undefined,
      flushHeld: () => undefined,
      awake: () => undefined,
    },
  );
  try {
    idle.arm();
    expect(await until(() => released === 1, 5_000)).toBe(true);
    await writeText(source, "export const x = 10;\n");
    expect(await until(() => wokenWith.length > 0, DevIdleSuspend.pollMs * 3)).toBe(true);
    expect(wokenWith[0]?.files).toEqual([source]);
    expect(watch).toHaveBeenCalled();
  } finally {
    idle.stop();
    watch.mockRestore();
  }
}, 15_000);
