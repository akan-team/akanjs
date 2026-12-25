import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import { unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Logger } from "akanjs/common";
import { seedOld, tempDirs, until } from "../test/testHelpers";
import { type ChangeBatch, HmrWatcher, type WatcherOptions } from "./hmrWatcher";
import { SourceMtimeIndex } from "./sourceMtimeIndex";

const TIMEOUT_MS = 15_000;
//? Longer than a test runs: only a report makes the watcher look.
const NEVER_MS = 600_000;
const logger = {
  verbose: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as unknown as Logger;
const makeRoot = tempDirs("akan-hmr-watcher-reports-");

type Listener = (event: string, filename: string) => void;
const listeners = new Map<string, Listener>();
const silent = { on: () => silent, close: () => undefined };
const watchSpy = spyOn(fs, "watch");
beforeAll(() => {
  watchSpy.mockImplementation(((root: string, _options: object, listener: Listener) => {
    listeners.set(root, listener);
    return silent;
  }) as unknown as typeof fs.watch);
});
beforeEach(() => listeners.clear());
afterAll(() => watchSpy.mockRestore());

const report = (root: string, ...files: string[]) => {
  for (const file of files) listeners.get(root)?.("change", path.relative(root, file));
};
const watcherOf = (root: string, options: Partial<WatcherOptions> = {}) => {
  const batches: ChangeBatch[] = [];
  const watcher = new HmrWatcher({
    roots: [root],
    logger,
    pollMs: NEVER_MS,
    onBatch: (batch) => void batches.push(batch),
    ...options,
  });
  const files = () => batches.map((batch) => batch.files);
  return {
    watcher,
    batches,
    files,
    handedOver: async (count: number) => await until(() => batches.length >= count, 5_000),
  };
};

describe("HmrWatcher and what fs.watch reports", () => {
  test(
    "hands over a save that nothing reports",
    async () => {
      const root = await makeRoot();
      const source = await seedOld(root, "lib/a.ts");
      const { watcher, files, handedOver } = watcherOf(root, { pollMs: 20 });
      await watcher.start();

      await writeFile(source, "export const x = 2;\n");

      expect(await handedOver(1)).toBe(true);
      expect(files()).toEqual([[source]]);
      watcher.stop();
    },
    TIMEOUT_MS,
  );

  test(
    "looks less often by itself where one look takes long",
    async () => {
      const root = await makeRoot();
      const source = await seedOld(root, "lib/a.ts");
      const looks = { quick: 0, slow: 0 };
      const baselineOf = async (name: keyof typeof looks, scanMs: number) => {
        const baseline = new SourceMtimeIndex({ roots: [root] });
        await baseline.prime();
        const collectChanges = baseline.collectChanges.bind(baseline);
        baseline.collectChanges = () => {
          looks[name]++;
          return collectChanges();
        };
        Object.defineProperty(baseline, "scanMs", { value: scanMs });
        return baseline;
      };
      const quick = watcherOf(root, { pollMs: 5, baseline: await baselineOf("quick", 0) });
      const slow = watcherOf(root, { pollMs: 5, verifyDelayMs: 0, baseline: await baselineOf("slow", 3_000) });
      await quick.watcher.start();
      await slow.watcher.start();
      expect(await until(() => looks.slow === 1 && looks.quick > 3, 5_000)).toBe(true);

      await writeFile(source, "export const x = 2;\n");

      expect(await quick.handedOver(1)).toBe(true);
      expect(slow.files()).toEqual([]);
      expect(looks.slow).toBe(1);
      quick.watcher.stop();
      slow.watcher.stop();
    },
    TIMEOUT_MS,
  );

  test(
    "hands over all five files of a save-all when one of them is reported",
    async () => {
      const root = await makeRoot();
      const sources = await Promise.all([0, 1, 2, 3, 4].map((i) => seedOld(root, `lib/File${i}.ts`)));
      const { watcher, batches, handedOver } = watcherOf(root);
      await watcher.start();

      for (const [i, abs] of sources.entries()) await writeFile(abs, `export const x = ${i}00;\n`);
      report(root, sources[4]);

      expect(await handedOver(1)).toBe(true);
      expect(batches.map((batch) => new Set(batch.files))).toEqual([new Set(sources)]);
      expect(watcher.unreportedChanges).toBe(4);
      watcher.stop();
    },
    TIMEOUT_MS,
  );

  test(
    "raises no batch for an older write reported late, while it takes its baseline or after",
    async () => {
      const root = await makeRoot();
      const [older, source] = [await seedOld(root, "lib/older.ts"), await seedOld(root, "lib/a.ts")];
      const { watcher, files, handedOver } = watcherOf(root);
      const starting = watcher.start();
      report(root, older);
      await starting;
      report(root, older);

      await writeFile(source, "export const x = 2;\n");
      report(root, source);

      expect(await handedOver(1)).toBe(true);
      expect(files()).toEqual([[source]]);
      watcher.stop();
    },
    TIMEOUT_MS,
  );

  test(
    "hands over what was saved since the moment it is given, and a removal reported while it takes its baseline",
    async () => {
      const root = await makeRoot();
      const [source, gone] = [await seedOld(root, "lib/a.ts"), await seedOld(root, "lib/gone.ts")];
      await seedOld(root, "lib/older.ts");
      const since = Date.now();
      await writeFile(source, "export const x = 2;\n");
      await unlink(gone);
      const { watcher, batches, handedOver } = watcherOf(root, { since });
      const starting = watcher.start();
      report(root, gone);
      await starting;

      expect(await handedOver(1)).toBe(true);
      expect(batches.map((batch) => new Set(batch.files))).toEqual([new Set([source, gone])]);
      watcher.stop();
    },
    TIMEOUT_MS,
  );

  test(
    "marks when a batch's window opened and when it was handed over",
    async () => {
      const root = await makeRoot();
      const source = await seedOld(root, "lib/a.ts");
      const { watcher, batches, handedOver } = watcherOf(root);
      await watcher.start();

      await writeFile(source, "export const x = 2;\n");
      const reportedAt = Date.now();
      report(root, source);

      expect(await handedOver(1)).toBe(true);
      expect(batches[0].trace?.eventAt).toBeGreaterThanOrEqual(reportedAt);
      expect(batches[0].trace?.flushAt).toBeGreaterThanOrEqual(batches[0].trace?.eventAt ?? Number.POSITIVE_INFINITY);
      watcher.stop();
    },
    TIMEOUT_MS,
  );

  test(
    "takes its debounce window from AKAN_DEV_WATCH_DEBOUNCE_MS when no option names one",
    async () => {
      const root = await makeRoot();
      const source = await seedOld(root, "lib/a.ts");
      const previous = process.env.AKAN_DEV_WATCH_DEBOUNCE_MS;
      process.env.AKAN_DEV_WATCH_DEBOUNCE_MS = "400";
      // Without the verification scan, which would otherwise hand the batch over at 250ms.
      const { watcher, batches, handedOver } = watcherOf(root, { verifyDelayMs: 0 });
      if (previous === undefined) delete process.env.AKAN_DEV_WATCH_DEBOUNCE_MS;
      else process.env.AKAN_DEV_WATCH_DEBOUNCE_MS = previous;
      await watcher.start();

      await writeFile(source, "export const x = 3;\n");
      report(root, source);

      expect(await handedOver(1)).toBe(true);
      const { eventAt = 0, flushAt = 0 } = batches[0].trace ?? {};
      expect(flushAt - eventAt).toBeGreaterThanOrEqual(395);
      watcher.stop();
    },
    TIMEOUT_MS,
  );
});
