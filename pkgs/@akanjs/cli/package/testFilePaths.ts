import { rm, rmdir } from "node:fs/promises";
import path from "node:path";

export class TestFilePaths {
  //? A scaffold writes the files under `templates/` into a workspace, its sample tests included.
  static readonly #scaffoldRoot = "templates/";
  static readonly #byName = /(?:^|\/)__fixtures__(?:\/|$)|\.(?:test|spec|fixture)(?:\.[a-z]+)?$/;
  static readonly #helperFolder = "test/";

  static #exportTargets(exportsField: unknown): string[] {
    if (typeof exportsField === "string") return [exportsField];
    if (!exportsField || typeof exportsField !== "object") return [];
    return Object.values(exportsField).flatMap((value) => TestFilePaths.#exportTargets(value));
  }
  static #exportsHelperFolder(exportsField: unknown) {
    return TestFilePaths.#exportTargets(exportsField).some((target) =>
      target.startsWith(`./${TestFilePaths.#helperFolder}`),
    );
  }
  static has(relativePath: string, exportsField: unknown) {
    if (relativePath.startsWith(TestFilePaths.#scaffoldRoot)) return false;
    if (TestFilePaths.#byName.test(relativePath)) return true;
    return (
      `${relativePath}/`.startsWith(TestFilePaths.#helperFolder) && !TestFilePaths.#exportsHelperFolder(exportsField)
    );
  }
  static async prune(distDir: string, exportsField: unknown) {
    const pruned: string[] = [];
    for await (const scanned of new Bun.Glob("**/*").scan({ cwd: distDir, dot: true })) {
      const relativePath = scanned.split(path.sep).join("/");
      if (relativePath.startsWith("node_modules/") || !TestFilePaths.has(relativePath, exportsField)) continue;
      await rm(path.join(distDir, scanned), { force: true });
      pruned.push(relativePath);
    }
    const ancestorsOf = (relativePath: string) => {
      const segments = relativePath.split("/").slice(0, -1);
      return segments.map((_, idx) => segments.slice(0, idx + 1).join("/"));
    };
    const emptied = [...new Set(pruned.flatMap(ancestorsOf))].sort((a, b) => b.length - a.length);
    //? A folder that still holds a file refuses `rmdir`, which is how a mixed folder is kept.
    for (const dir of emptied) await rmdir(path.join(distDir, dir)).catch(() => undefined);
    return pruned.sort();
  }
}
