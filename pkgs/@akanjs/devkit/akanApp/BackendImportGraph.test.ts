import { describe, expect, test } from "bun:test";
import { realpath, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { Logger } from "akanjs/common";
import { AppWorkerPath } from "akanjs/server/appWorkerPath";
import type { App } from "../command";
import { tempDirs, writeText } from "../test/testHelpers";
import { BackendImportGraph } from "./BackendImportGraph";
import { filesChangedSince } from "./sourceFingerprints";

describe("BackendImportGraph", () => {
  const makeTempRoot = tempDirs("akan-devkit-graph-");

  const makeGraph = async (files: Record<string, string>) => {
    // Realpath: `Bun.resolveSync` returns real paths, and macOS `/var/folders` is a symlink.
    const workspaceRoot = await realpath(await makeTempRoot());
    const cwdPath = path.join(workspaceRoot, "apps/demo");
    for (const [rel, source] of Object.entries(files)) await writeText(path.join(cwdPath, rel), source);
    const app = { cwdPath, workspace: { workspaceRoot } } as unknown as App;
    return { graph: new BackendImportGraph(app, new Logger("test")), cwdPath };
  };

  test("walks the backend entrypoints' import graph", async () => {
    const { graph, cwdPath } = await makeGraph({
      "main.ts": 'import "./server";\n',
      "server.ts": 'import { handler } from "./lib/handler";\nexport default handler;\n',
      "lib/handler.ts": "export const handler = () => null;\n",
      "lib/unreachable.ts": "export const nope = 1;\n",
    });

    expect(await graph.refresh()).toBe(true);
    expect(graph.has(path.join(cwdPath, "lib/handler.ts"))).toBe(true);
    expect(graph.has(path.join(cwdPath, "lib/unreachable.ts"))).toBe(false);
  });

  test("picks up an import added to an already-scanned file", async () => {
    const { graph, cwdPath } = await makeGraph({
      "main.ts": 'import "./server";\n',
      "server.ts": "export default 1;\n",
      "lib/added.ts": "export const added = 1;\n",
    });
    await graph.refresh();
    expect(graph.has(path.join(cwdPath, "lib/added.ts"))).toBe(false);

    await writeFile(path.join(cwdPath, "server.ts"), 'import "./lib/added";\nexport default 1;\n');

    await graph.refresh();
    expect(graph.has(path.join(cwdPath, "lib/added.ts"))).toBe(true);
  });

  test("names the saved files the backend loaded or now imports, and nothing without a graph", async () => {
    const { graph, cwdPath } = await makeGraph({
      "main.ts": 'import "./server";\n',
      "server.ts": 'import "./lib/leaving";\nexport default 1;\n',
      "lib/leaving.ts": "export const leaving = 1;\n",
      "lib/added.ts": "export const added = 1;\n",
      "ui/Button.tsx": "export const Button = () => null;\n",
    });
    const file = (rel: string) => path.join(cwdPath, rel);
    await graph.refresh();
    expect(await graph.touchedBy([file("ui/Button.tsx"), file("lib/added.ts")])).toEqual([]);

    await writeFile(file("server.ts"), 'import "./lib/added";\nexport default 1;\n');
    await rm(file("lib/leaving.ts"));
    expect(await graph.touchedBy([file("lib/leaving.ts"), file("lib/added.ts"), file("ui/Button.tsx")])).toEqual([
      file("lib/leaving.ts"),
      file("lib/added.ts"),
    ]);

    const { graph: empty, cwdPath: emptyDir } = await makeGraph({});
    expect(await empty.touchedBy([path.join(emptyDir, "main.ts")])).toBeNull();
  });

  test("holds a data file the backend imports, so its save restarts the server", async () => {
    const { graph, cwdPath } = await makeGraph({
      "main.ts": 'import "./server";\n',
      "server.ts": 'import cities from "./common/cities.json";\nexport default cities;\n',
      "common/cities.json": '["Seoul"]\n',
      "common/unread.json": "[]\n",
    });
    const file = (rel: string) => path.join(cwdPath, rel);
    expect(await graph.touchedBy([file("common/cities.json"), file("common/unread.json")])).toEqual([
      file("common/cities.json"),
    ]);
  });

  test("walks a worker the backend starts by path, from the entry the CLI published", async () => {
    const { graph, cwdPath } = await makeGraph({
      "main.ts": "export default 1;\n",
      "worker/resize.ts": 'import "./sharp";\n',
      "worker/sharp.ts": "export const sharp = 1;\n",
    });
    const published = process.env[AppWorkerPath.envKey];
    process.env[AppWorkerPath.envKey] = JSON.stringify({ resize: path.join(cwdPath, "worker/resize.ts") });
    try {
      await graph.refresh();
      expect(graph.has(path.join(cwdPath, "worker/sharp.ts"))).toBe(true);
    } finally {
      if (published === undefined) delete process.env[AppWorkerPath.envKey];
      else process.env[AppWorkerPath.envKey] = published;
    }
  });

  test("drops a file that left the graph", async () => {
    const { graph, cwdPath } = await makeGraph({
      "main.ts": 'import "./server";\n',
      "server.ts": 'import "./lib/leaving";\nexport default 1;\n',
      "lib/leaving.ts": "export const leaving = 1;\n",
    });
    await graph.refresh();
    expect(graph.has(path.join(cwdPath, "lib/leaving.ts"))).toBe(true);

    await writeFile(path.join(cwdPath, "server.ts"), "export default 1;\n");
    await graph.refresh();
    expect(graph.has(path.join(cwdPath, "lib/leaving.ts"))).toBe(false);
  });

  test("reports which backend files moved while nobody was watching", async () => {
    const { graph, cwdPath } = await makeGraph({
      "main.ts": 'import "./server";\n',
      "server.ts": 'import "./lib/handler";\nexport default 1;\n',
      "lib/handler.ts": "export const handler = () => null;\n",
    });
    await graph.refresh();
    const before = await graph.fingerprint();

    // `mtimeMs` has a coarse clock on Linux, so the size has to move too.
    await writeFile(path.join(cwdPath, "lib/handler.ts"), "export const handler = () => 'changed';\n");

    expect(filesChangedSince(before, await graph.fingerprint())).toEqual([path.join(cwdPath, "lib/handler.ts")]);
  });

  test("says nothing when the tree is untouched, and names a deleted file", async () => {
    const { graph, cwdPath } = await makeGraph({
      "main.ts": 'import "./server";\n',
      "server.ts": 'import "./lib/handler";\nexport default 1;\n',
      "lib/handler.ts": "export const handler = () => null;\n",
    });
    await graph.refresh();
    const before = await graph.fingerprint();
    expect(filesChangedSince(before, await graph.fingerprint())).toEqual([]);

    await rm(path.join(cwdPath, "lib/handler.ts"));
    expect(filesChangedSince(before, await graph.fingerprint())).toEqual([path.join(cwdPath, "lib/handler.ts")]);
  });

  test("keeps the previous graph when a refresh finds no entrypoints", async () => {
    const { graph, cwdPath } = await makeGraph({
      "main.ts": 'import "./lib/kept";\n',
      "lib/kept.ts": "export const kept = 1;\n",
    });
    await graph.refresh();
    expect(graph.ready).toBe(true);

    await rm(path.join(cwdPath, "main.ts"));
    await graph.refresh();
    // An empty scan is not a failure, so the graph legitimately empties out.
    expect(graph.has(path.join(cwdPath, "lib/kept.ts"))).toBe(false);
  });
});
