import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import {
  moduleFolderOf,
  moduleKinds,
  modulePathOf,
  moduleRoleFileOf,
  moduleRoles,
  scalarLibDir,
} from "akanjs/common/moduleConvention.ts";

export interface ModuleFolder {
  dir: string;
  name: string;
  system: string;
}

export interface EditorGrid {
  orientation: 0;
  groups: { groups?: Record<string, never>[] }[];
}

const systemKinds = ["apps", "libs"] as const;
const segment = /^[A-Za-z0-9][\w-]{0,63}$/;

const isDirectory = (dir: string) => existsSync(dir) && statSync(dir).isDirectory();
const namesIn = (dir: string) => (isDirectory(dir) ? readdirSync(dir).sort() : []);

export class ModuleLayout {
  static folderOf(root: string, fileName: string): ModuleFolder | null {
    const module = modulePathOf(path.relative(root, fileName).split(path.sep).join("/"));
    if (!module) return null;
    const dir = path.join(root, module.dir);
    return isDirectory(dir) ? { dir, name: module.name, system: module.owner.split("/")[1] ?? "" } : null;
  }

  static folderFor(root: string, system: string, module: string): ModuleFolder | null {
    if (!segment.test(system) || !segment.test(module)) return null;
    for (const systemKind of systemKinds)
      for (const kind of moduleKinds) {
        const dir = path.join(root, systemKind, system, "lib", moduleFolderOf(kind, module));
        if (isDirectory(dir)) return { dir, name: module, system };
      }
    return null;
  }

  static modulesOf(root: string): ModuleFolder[] {
    return systemKinds.flatMap((systemKind) =>
      namesIn(path.join(root, systemKind)).flatMap((system) => {
        const lib = path.join(root, systemKind, system, "lib");
        return [...namesIn(lib), ...namesIn(path.join(lib, scalarLibDir)).map((name) => `${scalarLibDir}/${name}`)]
          .map((folder) => ModuleLayout.folderOf(root, path.join(lib, folder)))
          .filter((folder): folder is ModuleFolder => !!folder && ModuleLayout.filesIn(folder).length > 0);
      }),
    );
  }

  static filesIn({ dir, name }: ModuleFolder): string[] {
    return moduleRoles.map((role) => path.join(dir, moduleRoleFileOf(name, role))).filter((file) => existsSync(file));
  }

  static gridOf(count: number, { besideStudio = false } = {}): EditorGrid {
    const files =
      count <= 3
        ? Array.from({ length: Math.max(count, 1) }, () => ({}))
        : Array.from({ length: Math.ceil(count / 2) }, (_, idx) => ({
            groups: idx * 2 + 1 < count ? [{}, {}] : [{}],
          }));
    return { orientation: 0, groups: besideStudio ? [...files, {}] : files };
  }
}
