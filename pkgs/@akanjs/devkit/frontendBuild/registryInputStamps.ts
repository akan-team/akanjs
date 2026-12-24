import fs from "node:fs";
import path from "node:path";
import { CsrDevPaths } from "./csrDevPaths";

interface PlaceStamp {
  stamp: string;
  movedAt: number;
}

//* What a registry module's output depends on beside its own source: for app code the package.json and tsconfig files
//* above it, for an npm file the install of its package. One instance answers for one moment: it keeps what it read.
export class RegistryInputStamps {
  /** Recorded for a place that changed while a build read it, and equal to no stamp taken later. */
  static readonly unsettled = "unsettled";
  static readonly #configFiles = ["package.json", "tsconfig.json", "jsconfig.json"];
  static readonly #modulesDir = `${path.sep}node_modules${path.sep}`;
  readonly #paths: CsrDevPaths;
  readonly #stamps = new Map<string, PlaceStamp>();
  readonly #foldersAbove = new Map<string, string[]>();

  constructor(paths: CsrDevPaths) {
    this.#paths = paths;
  }

  /** The folder of the npm package a file belongs to, or null for app code. */
  static packageDirOf(file: string): string | null {
    const index = file.lastIndexOf(RegistryInputStamps.#modulesDir);
    if (index < 0) return null;
    const start = index + RegistryInputStamps.#modulesDir.length;
    const [scope = "", name = ""] = file.slice(start).split(path.sep);
    return file.slice(0, start) + (scope.startsWith("@") ? path.join(scope, name) : scope);
  }

  /** The folders whose stamps decide for a file. */
  placesOf(file: string): string[] {
    const packageDir = RegistryInputStamps.packageDirOf(file);
    return packageDir ? [packageDir] : this.#above(path.dirname(file));
  }

  /** Adds the stamps of what `file` was built under; `since` is when that build began. */
  record(stamps: Record<string, string>, file: string, since: number): void {
    for (const place of this.placesOf(file)) {
      const { stamp, movedAt } = this.#read(place);
      const now = movedAt >= since ? RegistryInputStamps.unsettled : stamp;
      const key = this.#keyOf(place);
      const recorded = stamps[key];
      if (recorded === undefined) stamps[key] = now;
      else if (recorded !== now) stamps[key] = RegistryInputStamps.unsettled;
    }
  }

  hold(stamps: Record<string, string>, file: string): boolean {
    return this.placesOf(file).every((place) => stamps[this.#keyOf(place)] === this.#read(place).stamp);
  }

  #keyOf(place: string): string {
    const relative = path.relative(this.#paths.root, place);
    return relative.startsWith("..") || path.isAbsolute(relative) ? place : relative.split(path.sep).join("/");
  }

  #above(dir: string): string[] {
    let folders = this.#foldersAbove.get(dir);
    if (!folders) {
      const parent = path.dirname(dir);
      folders = parent === dir ? [dir] : [dir, ...this.#above(parent)];
      this.#foldersAbove.set(dir, folders);
    }
    return folders;
  }

  #read(place: string): PlaceStamp {
    let read = this.#stamps.get(place);
    if (!read) {
      read = RegistryInputStamps.packageDirOf(`${place}${path.sep}`)
        ? RegistryInputStamps.#installOf(place)
        : RegistryInputStamps.#configOf(place);
      this.#stamps.set(place, read);
    }
    return read;
  }

  //? The folder's ctime: an installed file keeps the mtime its package was published with, the same in every version.
  static #installOf(packageDir: string): PlaceStamp {
    const dir = fs.statSync(packageDir, { throwIfNoEntry: false });
    const manifest = fs.statSync(path.join(packageDir, "package.json"), { throwIfNoEntry: false });
    return {
      stamp: `${dir?.ctimeMs ?? -1}:${manifest?.mtimeMs ?? -1}:${manifest?.size ?? -1}`,
      movedAt: dir?.ctimeMs ?? 0,
    };
  }

  static #configOf(dir: string): PlaceStamp {
    const read = new Map<string, string>();
    let movedAt = 0;
    const pending = RegistryInputStamps.#configFiles.map((name) => path.join(dir, name));
    for (const file of pending) {
      if (read.has(file)) continue;
      const stats = fs.statSync(file, { throwIfNoEntry: false });
      if (!stats?.isFile()) continue;
      const text = fs.readFileSync(file, "utf8");
      read.set(file, text);
      movedAt = Math.max(movedAt, stats.mtimeMs);
      if (path.basename(file) !== "package.json") pending.push(...RegistryInputStamps.#extendedBy(file, text));
    }
    return { stamp: read.size > 0 ? Bun.hash(JSON.stringify([...read])).toString(36) : "", movedAt };
  }

  static #extendedBy(file: string, text: string): string[] {
    const [, extended = ""] = /"extends"\s*:\s*(\[[^\]]*\]|"[^"]*")/.exec(text) ?? [];
    return [...extended.matchAll(/"([^"]+)"/g)].flatMap(([, specifier = ""]) => {
      const dir = path.dirname(file);
      if (specifier.startsWith(".") || path.isAbsolute(specifier)) {
        const target = path.resolve(dir, specifier);
        return [target, `${target}.json`];
      }
      const resolved = CsrDevPaths.tryResolve(specifier, dir) ?? CsrDevPaths.tryResolve(`${specifier}.json`, dir);
      return resolved ? [resolved] : [];
    });
  }
}
