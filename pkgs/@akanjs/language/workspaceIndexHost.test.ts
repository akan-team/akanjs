import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { type IndexedRoot, WorkspaceIndexHost } from "./workspaceIndexHost";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "akan-index-host-")));
const files = [
  "apps/demo/akan.config.ts",
  "apps/demo/lib/memo/memo.signal.ts",
  "apps/demo/page/memo.tsx",
  "apps/demo/page/notes.md",
  "apps/demo/node_modules/pkg/index.ts",
  "apps/demo/dist/out.ts",
  "apps/demo/.akan/cache.ts",
  "apps/demo/.cache/tmp.ts",
  "libs/shared/lib/user/user.constant.ts",
  "pkgs/tool/index.ts",
];
for (const file of files) {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), `// ${file}\n`);
}
afterAll(() => rmSync(root, { recursive: true, force: true }));

const at = (file: string) => path.join(root, file);
const recorderOf = (dir: string) => {
  const texts = new Map<string, string>();
  const entry: IndexedRoot = {
    root: dir,
    index: {
      setFile: (fileName, text) => texts.set(fileName, text),
      removeFile: (fileName) => texts.delete(fileName),
    },
  };
  return { entry, texts };
};
const hostOf = (overrides: Partial<ConstructorParameters<typeof WorkspaceIndexHost>[0]> = {}) =>
  new WorkspaceIndexHost({
    readText: (fileName) => {
      try {
        return readFileSync(fileName, "utf8");
      } catch {
        return undefined;
      }
    },
    list: WorkspaceIndexHost.listSources,
    onError: () => undefined,
    ...overrides,
  });

describe("WorkspaceIndexHost", () => {
  it("indexes .ts and .tsx under apps/ and libs/, outside node_modules, dist and every dot directory", async () => {
    const indexed = ["apps/demo/akan.config.ts", "apps/demo/lib/memo/memo.signal.ts", "apps/demo/page/memo.tsx"];
    expect(files.filter((file) => WorkspaceIndexHost.isIndexed(root, at(file)))).toEqual([
      ...indexed,
      "libs/shared/lib/user/user.constant.ts",
    ]);
    expect(WorkspaceIndexHost.isIndexed(root, path.join(root, "..", "apps/demo/page/memo.tsx"))).toBe(false);
    const listed = new Set((await hostOf().sourcesOf(root)).map((file) => WorkspaceIndexHost.relativeIn(root, file)));
    expect(listed).toEqual(new Set([...indexed, "libs/shared/lib/user/user.constant.ts"]));
  });

  it("drops what a lister returns from a folder the walk would have skipped", async () => {
    const host = hostOf({ list: () => files.map(at) });
    expect((await host.sourcesOf(root)).some((file) => file.includes(".cache") || file.includes(".akan"))).toBe(false);
  });

  it("finds the workspace root above a folder, by an app or lib with akan.config.ts", () => {
    expect(WorkspaceIndexHost.workspaceRootOf(at("apps/demo/lib/memo"))).toBe(root);
    expect(WorkspaceIndexHost.workspaceRootOf(at("libs/shared"))).toBe(root);
    expect(WorkspaceIndexHost.isAkanRoot(at("apps/demo"))).toBe(false);
  });

  it("answers a file with its innermost root, and no file outside every root", () => {
    const host = hostOf();
    const outer = recorderOf(root);
    const inner = recorderOf(at("apps/demo/page"));
    host.use([outer.entry, inner.entry]);
    expect(host.entryOf(at("apps/demo/page/memo.tsx"))).toBe(inner.entry);
    expect(host.entryOf(at("apps/demo/lib/memo/memo.signal.ts"))).toBe(outer.entry);
    expect(host.entryOf(path.join(root, "..", "elsewhere.ts"))).toBeUndefined();
    expect(host.indexedEntryOf(at("apps/demo/.akan/cache.ts"))).toBeUndefined();
  });

  it("fills an index, stops when the fill is no longer current, and keeps going past a file that throws", async () => {
    const host = hostOf();
    const { entry, texts } = recorderOf(root);
    const sources = await host.sourcesOf(root);
    expect(await host.fill(entry.index, sources)).toEqual({ failures: [] });
    expect(texts.size).toBe(sources.length);

    const many = Array.from({ length: WorkspaceIndexHost.filesPerYield + 1 }, () => at("apps/demo/page/memo.tsx"));
    expect(await host.fill(entry.index, many, () => false)).toBeNull();

    const failing = {
      setFile: () => {
        throw new Error("unparsable");
      },
      removeFile: () => undefined,
    };
    expect((await host.fill(failing, sources))?.failures).toHaveLength(sources.length);
  });

  it("sets a file with text, removes one without, reports a throw, and ignores a path it does not index", () => {
    const errors: string[] = [];
    const host = hostOf({ onError: (fileName) => errors.push(fileName) });
    const { entry, texts } = recorderOf(root);
    host.use([entry]);
    const page = at("apps/demo/page/memo.tsx");
    expect(host.update(page, "next")).toBe(true);
    expect(texts.get(page)).toBe("next");
    expect(host.update(page, undefined)).toBe(true);
    expect(texts.has(page)).toBe(false);
    expect(host.update(at("apps/demo/dist/out.ts"), "x")).toBe(false);
    expect(host.refresh(page)).toBe(true);
    expect(texts.get(page)).toBe("// apps/demo/page/memo.tsx\n");

    entry.index.setFile = () => {
      throw new Error("unparsable");
    };
    host.update(page, "again");
    expect(errors).toEqual([page]);
  });

  it("finds the files a folder's one event is about: the indexed ones, the ones on disk, and none for a skipped folder", async () => {
    const host = hostOf();
    const { entry } = recorderOf(root);
    await host.fill(entry.index, await host.sourcesOf(root));
    host.use([entry]);
    const page = at("apps/demo/page/memo.tsx");
    expect(host.sourcesAt(page)).toEqual([page]);
    expect(host.sourcesAt(at("apps/demo/page"))).toEqual([page]);
    expect(host.sourcesAt(at("apps/demo")).toSorted()).toEqual(
      [at("apps/demo/akan.config.ts"), at("apps/demo/lib/memo/memo.signal.ts"), page].toSorted(),
    );
    const gone = at("apps/demo/lib/gone/gone.signal.ts");
    host.update(gone, "text");
    expect(host.sourcesAt(at("apps/demo/lib/gone"))).toEqual([gone]);
    host.update(gone, undefined);
    for (const other of ["apps/demo/lib/gone", "apps/demo/dist", "apps/demo/page/notes.md", "pkgs/tool", "apps/dem"])
      expect(host.sourcesAt(at(other))).toEqual([]);
  });

  it("holds an edit until flushed, runs one update for a burst, and drops a cancelled edit", () => {
    let text = "first";
    const host = hostOf({ readText: () => text });
    const { entry, texts } = recorderOf(root);
    host.use([entry]);
    const page = at("apps/demo/page/memo.tsx");
    const signal = at("apps/demo/lib/memo/memo.signal.ts");
    host.schedule(page);
    text = "second";
    host.schedule(page);
    expect(texts.has(page)).toBe(false);
    host.flush();
    expect(texts.get(page)).toBe("second");

    host.schedule(signal);
    host.cancel(signal);
    host.flush();
    expect(texts.has(signal)).toBe(false);
    host.schedule(signal);
    host.clear();
    host.flush();
    expect(texts.has(signal)).toBe(false);
  });
});
