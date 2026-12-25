import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import fs from "node:fs";
import type { Logger } from "akanjs/common";
import type { ChangeBatch } from "akanjs/server/buildContract";
import type { App } from "../command";
import { seedOld, tempDirs, until, writeText } from "../test/testHelpers";

let root = "";
mock.module("../frontendBuild/watchRootResolver", () => ({
  WatchRootResolver: class {
    async resolve() {
      return [root];
    }
  },
}));

const { DevIdleSuspend } = await import("./devIdleSuspend");
const { HmrWatcher } = await import("../frontendBuild/hmrWatcher");

const logger = {
  info: () => undefined,
  verbose: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as unknown as Logger;
const makeRoot = tempDirs("akan-idle-suspend-poll-");

let previous: string | undefined;
beforeEach(() => {
  previous = process.env.AKAN_DEV_IDLE_SUSPEND_MS;
});
afterEach(() => {
  if (previous === undefined) delete process.env.AKAN_DEV_IDLE_SUSPEND_MS;
  else process.env.AKAN_DEV_IDLE_SUSPEND_MS = previous;
});

const silentWatcher = { on: () => silentWatcher, close: () => undefined };

const suspendOf = (idleMs: string) => {
  process.env.AKAN_DEV_IDLE_SUSPEND_MS = idleMs;
  const seen = { released: 0, wokenWith: [] as (ChangeBatch | null)[] };
  const idle = new DevIdleSuspend(
    {} as App,
    { logger },
    {
      readiness: () => ({ builderReady: true, backendReady: true, buildFailed: false, restartPending: false }),
      release: () => {
        seen.released++;
      },
      wake: async (batch) => {
        seen.wokenWith.push(batch);
      },
      wakeFailed: () => undefined,
      flushHeld: () => undefined,
      awake: () => undefined,
    },
  );
  return { idle, seen };
};

test("a save wakes the suspended host though the file watcher never reports it", async () => {
  root = await makeRoot();
  const source = await seedOld(root, "webkit/useShell.tsx");
  const watch = spyOn(fs, "watch").mockImplementation((() => silentWatcher) as unknown as typeof fs.watch);
  const { idle, seen } = suspendOf("5");
  try {
    idle.arm();
    expect(await until(() => seen.released === 1, 5_000)).toBe(true);
    await writeText(source, "export const x = 10;\n");
    expect(await until(() => seen.wokenWith.length > 0, HmrWatcher.pollMs * 3)).toBe(true);
    expect(seen.wokenWith[0]?.files).toEqual([source]);
    expect(watch).toHaveBeenCalled();
  } finally {
    idle.stop();
    watch.mockRestore();
  }
}, 15_000);

test("a save the builder had not noticed when the host suspended wakes it", async () => {
  root = await makeRoot();
  const source = await seedOld(root, "webkit/useShell.tsx");
  await seedOld(root, "webkit/useOther.tsx");
  const watch = spyOn(fs, "watch").mockImplementation((() => silentWatcher) as unknown as typeof fs.watch);
  const { idle, seen } = suspendOf("500");
  try {
    idle.arm();
    await writeText(source, "export const x = 10;\n");
    expect(await until(() => seen.wokenWith.length > 0, HmrWatcher.pollMs * 3)).toBe(true);
    expect(seen.released).toBe(1);
    expect(seen.wokenWith.map((batch) => batch?.files)).toEqual([[source]]);
  } finally {
    idle.stop();
    watch.mockRestore();
  }
}, 15_000);
