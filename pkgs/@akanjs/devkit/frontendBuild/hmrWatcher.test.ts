import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, open, readFile, rename, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Logger } from "akanjs/common";
import { seedOld, TestFolders, until } from "../test/testHelpers";
import { type ChangeBatch, HmrWatcher, type WatcherOptions } from "./hmrWatcher";
import { SourceMtimeIndex } from "./sourceMtimeIndex";

// The real Bun watcher, not a fake: it may report a save, one of several, or none, and each save must be handed over.
const TEST_TIMEOUT_MS = 15_000;
//? Longer than a test runs: only a report makes the watcher look.
const NEVER_MS = 600_000;

const started: HmrWatcher[] = [];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const silentLogger = {
  trace: () => undefined,
  verbose: () => undefined,
  debug: () => undefined,
  log: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as unknown as Logger;

const watch = async (root: string, options: Partial<WatcherOptions> = {}) => {
  const batches: ChangeBatch[] = [];
  const watcher = new HmrWatcher({
    roots: [root],
    logger: silentLogger,
    onBatch: (batch) => void batches.push(batch),
    ...options,
  });
  started.push(watcher);
  await watcher.start();
  const handedOver = async (...files: string[]) =>
    await until(() => files.every((file) => batches.some((batch) => batch.files.includes(file))), TEST_TIMEOUT_MS);
  return { watcher, batches, handedOver };
};

//? The tests sit out real watcher windows side by side, so what they share is released once all of them are done.
let parent = "";
const makeRoot = async () => await mkdtemp(path.join(parent, "root-"));
beforeAll(async () => {
  parent = await mkdtemp(path.join(tmpdir(), "akan-hmr-watcher-"));
});
afterAll(async () => {
  for (const watcher of started) watcher.stop();
  await TestFolders.remove(parent);
});

describe("HmrWatcher", () => {
  test.concurrent(
    "reports every file of a save-all",
    async () => {
      const root = await makeRoot();
      const files = await Promise.all([0, 1, 2, 3, 4].map((i) => seedOld(root, `lib/File${i}.ts`)));
      const { handedOver } = await watch(root);

      for (const [i, abs] of files.entries()) await writeFile(abs, `export const x = ${i}00;\n`);

      expect(await handedOver(...files)).toBe(true);
    },
    TEST_TIMEOUT_MS,
  );

  test.concurrent(
    "reports a save half a second after it began, which macOS often reports to nobody",
    async () => {
      const root = await makeRoot();
      const source = await seedOld(root, "lib/a.ts");
      const { batches, handedOver } = await watch(root);

      await sleep(500);
      await writeFile(source, "export const x = 2;\n");

      expect(await handedOver(source)).toBe(true);
      expect(batches.map((batch) => batch.files)).toEqual([[source]]);
    },
    TEST_TIMEOUT_MS,
  );

  //? The only test that needs a real report. macOS drops some, so the save is repeated until one is reported.
  test.concurrent(
    "looks at once when fs.watch reports a save",
    async () => {
      const root = await makeRoot();
      const source = await seedOld(root, "lib/a.ts");
      const { batches } = await watch(root, { pollMs: NEVER_MS });

      const deadline = Date.now() + TEST_TIMEOUT_MS - 1_000;
      for (let n = 2; batches.length === 0 && Date.now() < deadline; n++) {
        await writeFile(source, `export const x = ${n};\n`);
        await sleep(200);
      }

      expect(batches[0]?.files).toEqual([source]);
    },
    TEST_TIMEOUT_MS,
  );

  test.concurrent(
    "reports once a save that lands in the same window as a build's artifact burst",
    async () => {
      const root = await makeRoot();
      const source = await seedOld(root, "lib/a.ts");
      const later = await seedOld(root, "lib/later.ts");
      const { batches, handedOver } = await watch(root);

      const artifactDir = path.join(root, ".akan", "artifact", "server");
      await mkdir(artifactDir, { recursive: true });
      for (let i = 0; i < 60; i++) await writeFile(path.join(artifactDir, `chunk-${i}.js`), "x".repeat(8192));
      await writeFile(path.join(artifactDir, "pages.js"), "y".repeat(4 * 1024 * 1024));
      //? In one step: a slow disk can show a file emptied and then written as two saves.
      await writeFile(path.join(artifactDir, "a.ts"), "export const x = 999;\n");
      await rename(path.join(artifactDir, "a.ts"), source);
      expect(await handedOver(source)).toBe(true);
      await writeFile(later, "export const x = 2;\n");
      expect(await handedOver(later)).toBe(true);

      expect(batches.map((batch) => batch.files)).toEqual([[source], [later]]);
    },
    TEST_TIMEOUT_MS,
  );

  test.concurrent(
    "raises no batch for build output alone",
    async () => {
      const root = await makeRoot();
      const later = await seedOld(root, "lib/later.ts");
      const { batches, handedOver } = await watch(root);

      const artifactDir = path.join(root, ".akan", "artifact");
      await mkdir(artifactDir, { recursive: true });
      for (let i = 0; i < 20; i++) await writeFile(path.join(artifactDir, `chunk-${i}.js`), "x".repeat(4096));
      await writeFile(later, "export const x = 2;\n");
      expect(await handedOver(later)).toBe(true);

      expect(batches.map((batch) => batch.files)).toEqual([[later]]);
    },
    TEST_TIMEOUT_MS,
  );

  test.concurrent(
    "classifies a stylesheet edit as css and a config edit as config",
    async () => {
      const root = await makeRoot();
      const style = await seedOld(root, "ui/app.css", ".a{color:red}\n");
      const config = await seedOld(root, "akan.config.ts", "export default {};\n");
      const { batches, handedOver } = await watch(root);

      await writeFile(style, ".a{color:blue}\n");
      expect(await handedOver(style)).toBe(true);
      await writeFile(config, "export default { basePaths: [] };\n");
      expect(await handedOver(config)).toBe(true);

      expect(batches.map((batch) => [...batch.kinds])).toEqual([["css"], ["config"]]);
    },
    TEST_TIMEOUT_MS,
  );

  test.concurrent(
    "hands over a save once it is written, not while it is emptied",
    async () => {
      const root = await makeRoot();
      const source = await seedOld(root, "lib/a.ts");
      const handedOver: string[] = [];
      await watch(root, { pollMs: 20, onBatch: async () => void handedOver.push(await readFile(source, "utf8")) });

      const save = await open(source, "w");
      await sleep(120);
      await save.writeFile("export const x = 2;\n");
      await save.close();

      expect(await until(() => handedOver.length > 0, TEST_TIMEOUT_MS)).toBe(true);
      expect(handedOver).toEqual(["export const x = 2;\n"]);
    },
    TEST_TIMEOUT_MS,
  );

  test.concurrent(
    "reports what was saved between its baseline and its start",
    async () => {
      const root = await makeRoot();
      const source = await seedOld(root, "lib/a.ts");
      await seedOld(root, "lib/b.ts");
      const baseline = new SourceMtimeIndex({ roots: [root] });
      await baseline.prime();
      await writeFile(source, "export const x = 20;\n");
      const { batches, handedOver } = await watch(root, { baseline });

      expect(await handedOver(source)).toBe(true);
      expect(batches.map((batch) => batch.files)).toEqual([[source]]);
    },
    TEST_TIMEOUT_MS,
  );

  test.concurrent(
    "takes its own baseline when the one it is given is of other roots, and reports what was saved since that one",
    async () => {
      const [root, other] = [await makeRoot(), await makeRoot()];
      const source = await seedOld(root, "lib/a.ts");
      const later = await seedOld(root, "lib/later.ts");
      const baseline = new SourceMtimeIndex({ roots: [other] });
      await baseline.prime();
      await writeFile(source, "export const x = 30;\n");
      const { batches, handedOver } = await watch(root, { baseline });
      expect(await handedOver(source)).toBe(true);

      await writeFile(later, "export const x = 31;\n");
      expect(await handedOver(later)).toBe(true);
      expect(batches.map((batch) => batch.files)).toEqual([[source], [later]]);
    },
    TEST_TIMEOUT_MS,
  );

  test.concurrent.skipIf(process.getuid?.() === 0 || process.platform === "win32")(
    "warns at startup when part of the tree cannot be read",
    async () => {
      const root = await makeRoot();
      const hidden = await seedOld(root, "locked/b.ts");
      await chmod(path.dirname(hidden), 0o000);
      const warnings: string[] = [];

      const logger = { ...silentLogger, warn: (msg: string) => void warnings.push(msg) } as unknown as Logger;
      await watch(root, { logger });
      // Restored before asserting: a failed assertion would leave a directory `rm` cannot traverse.
      await chmod(path.dirname(hidden), 0o755);

      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain("will not rebuild");
      expect(warnings[0]).toContain("EACCES");
    },
    TEST_TIMEOUT_MS,
  );

  test.concurrent(
    "reports nothing after stop(), while another watcher of the same files goes on",
    async () => {
      const root = await makeRoot();
      const source = await seedOld(root, "lib/a.ts");
      const stopped = await watch(root, { pollMs: 20 });
      const other = await watch(root);

      stopped.watcher.stop();
      await writeFile(source, "export const x = 5;\n");

      expect(await other.handedOver(source)).toBe(true);
      expect(stopped.batches).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );
});
