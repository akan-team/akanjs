import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import {
  moduleFolderOf,
  type ModuleKind,
  moduleKindOfLibDir,
  moduleRequiredRoleOf,
  moduleRoleFileOf,
  moduleUiIndexOf,
  scalarLibDir,
} from "akanjs/common";
import { facetBarrelOf, isFacetFolderIndex } from "akanjs/common/facetBarrel.ts";

export interface ModuleFolder {
  kind: ModuleKind;
  name: string;
  folder: string;
  files: string[];
  dirs: string[];
}

const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export class ModuleLayout {
  //? Dot entries are skipped, as the `Bun.Glob("*")` listing sync has always read these folders through skips them.
  //? A `*.tsbuildinfo` is the cache `tsc` or `bun check` leaves beside whichever tsconfig it was run on.
  static async entriesOf(dir: string) {
    const entries = (await readdir(dir, { withFileTypes: true }).catch(() => [])).filter(
      (entry) => !entry.name.startsWith(".") && !entry.name.endsWith(".tsbuildinfo"),
    );
    const isDirs = await Promise.all(
      entries.map(
        async (entry) => entry.isDirectory() || (entry.isSymbolicLink() && (await ModuleLayout.isDir(dir, entry.name))),
      ),
    );
    const namesOf = (isDir: boolean) =>
      entries
        .filter((_, idx) => isDirs[idx] === isDir)
        .map((entry) => entry.name)
        .sort(byName);
    return { files: namesOf(false), dirs: namesOf(true) };
  }

  static async isDir(...segments: string[]) {
    return !!(await stat(path.join(...segments)).catch(() => null))?.isDirectory();
  }

  static async facetIndexOf(facetDir: string) {
    const { files, dirs } = await ModuleLayout.entriesOf(facetDir);
    const holdsIndex = await Promise.all(
      dirs.map(async (dir) => (await ModuleLayout.entriesOf(path.join(facetDir, dir))).files.some(isFacetFolderIndex)),
    );
    return facetBarrelOf(
      path.basename(facetDir),
      files,
      dirs.filter((_, idx) => holdsIndex[idx]),
    );
  }

  static async foldersOf(sysRoot: string): Promise<ModuleFolder[]> {
    const lib = path.join(sysRoot, "lib");
    const [{ dirs }, { dirs: scalarDirs }] = await Promise.all([
      ModuleLayout.entriesOf(lib),
      ModuleLayout.entriesOf(path.join(lib, scalarLibDir)),
    ]);
    const named = [
      ...dirs.flatMap((dirname) => {
        const kind = moduleKindOfLibDir(dirname);
        const name = kind === "service" ? dirname.slice(1) : dirname;
        return kind && name ? [{ kind, name }] : [];
      }),
      ...scalarDirs.map((name) => ({ kind: "scalar" as const, name })),
    ];
    return await Promise.all(
      named.map(async ({ kind, name }) => {
        const folder = moduleFolderOf(kind, name);
        return { kind, name, folder, ...(await ModuleLayout.entriesOf(path.join(lib, folder))) };
      }),
    );
  }

  static async modulesOf(sysRoot: string, kind?: ModuleKind): Promise<ModuleFolder[]> {
    return (await ModuleLayout.foldersOf(sysRoot)).filter(
      (folder) => (!kind || folder.kind === kind) && ModuleLayout.isModule(folder),
    );
  }

  static isModule({ kind, name, files }: ModuleFolder) {
    return files.includes(moduleRoleFileOf(name, moduleRequiredRoleOf[kind]));
  }

  static async uiIndexOf(moduleDir: string, kind: ModuleKind, name: string) {
    return moduleUiIndexOf(kind, name, (await ModuleLayout.entriesOf(moduleDir)).files);
  }
}
